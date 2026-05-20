import { Command, CommandRunner, SubCommand } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { promises as fs } from 'fs';
import * as path from 'path';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE, StateJobPayload } from 'sbr/core';
import { ProcessMonitorService, ProcessState, ProcessStatus } from 'sbr/process-monitor';
import { deduplicateItems } from 'sbr/data-extraction';
import type { SpecbookItem, ExtractionCheckpoint } from 'sbr/data-extraction';

const STATUS_ICON: Record<ProcessStatus, string> = {
  pending: '⏳',
  running: '▶',
  paused: '⏸',
  cancelled: '✗',
  completed: '✓',
  failed: '✗',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

function formatAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.round(ms / 3_600_000)}h`;
}

function resolveQueue(
  name: string | null,
  orchQueue: Queue,
  pdfQueue: Queue,
  llmQueue: Queue,
): Queue | null {
  if (!name) return null;
  const map: Record<string, Queue> = {
    [ORCHESTRATOR_QUEUE]: orchQueue,
    [PDF_TO_MD_QUEUE]: pdfQueue,
    [LLM_QUEUE]: llmQueue,
  };
  return map[name] ?? null;
}

async function cancelBullMqJob(queue: Queue, jobId: string): Promise<void> {
  const job = await queue.getJob(jobId);
  if (!job) return;
  try {
    await job.remove();
  } catch {
    await (job as any).remove({ force: true });
  }
}

// ── List ──────────────────────────────────────────────────────────────────────

@SubCommand({ name: 'list', description: 'Lista todos los procesos registrados' })
export class ProcessListCommand extends CommandRunner {
  constructor(private readonly processMonitor: ProcessMonitorService) {
    super();
  }

  async run(): Promise<void> {
    const processes = await this.processMonitor.getAll();

    if (processes.length === 0) {
      console.log('\n  (sin procesos registrados)\n');
      process.exit(0);
    }

    console.log(`\n  ${'ID'.padEnd(38)} ${'Estado'.padEnd(12)} ${'Paso'.padEnd(12)} Edad`);
    console.log(`  ${'─'.repeat(72)}`);

    for (const p of processes) {
      const icon = STATUS_ICON[p.status] ?? '?';
      const step = p.currentStep ?? '-';
      const age = formatAge(p.createdAt);
      console.log(
        `  ${p.processId.padEnd(38)} ${(icon + ' ' + p.status).padEnd(12)} ${step.padEnd(12)} ${age}`,
      );
    }

    console.log('');
    process.exit(0);
  }
}

// ── Status ────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'status',
  description: 'Muestra el estado detallado de un proceso',
  arguments: '<processId>',
})
export class ProcessStatusCommand extends CommandRunner {
  constructor(private readonly processMonitor: ProcessMonitorService) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const processId = passedParam[0];
    const state = await this.processMonitor.getById(processId);

    if (!state) {
      console.error(`\n  ✗ Proceso "${processId}" no encontrado.\n`);
      process.exit(1);
    }

    printState(state);
    process.exit(0);
  }
}

function printState(s: ProcessState): void {
  const icon = STATUS_ICON[s.status] ?? '?';
  console.log(`
  Proceso:      ${s.processId}
  Estado:       ${icon} ${s.status}
  Paso actual:  ${s.currentStep ?? '-'}
  Job actual:   ${s.currentJobId ?? '-'} ${s.currentQueue ? `(${s.currentQueue})` : ''}
  PDF:          ${s.pdfUrl ?? '-'}
  Directorio:   ${s.outputDir ?? '-'}
  Creado:       ${formatDate(s.createdAt)}
  Actualizado:  ${formatDate(s.updatedAt)}${s.error ? `\n  Error:        ${s.error}` : ''}
`);
}

// ── Pause ─────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'pause',
  description: 'Pausa un proceso cancelando su worker actual',
  arguments: '<processId>',
})
export class ProcessPauseCommand extends CommandRunner {
  constructor(
    private readonly processMonitor: ProcessMonitorService,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const processId = passedParam[0];
    const state = await this.processMonitor.getById(processId);

    if (!state) {
      console.error(`\n  ✗ Proceso "${processId}" no encontrado.\n`);
      process.exit(1);
    }

    if (state.status !== 'running') {
      console.error(`\n  ✗ Proceso no está en ejecución (estado: ${state.status}).\n`);
      process.exit(1);
    }

    if (state.currentJobId && state.currentQueue) {
      const queue = resolveQueue(state.currentQueue, this.orchQueue, this.pdfQueue, this.llmQueue);
      if (queue) {
        await cancelBullMqJob(queue, state.currentJobId);
      }
    }

    if (state.orchestratorJobId) {
      await cancelBullMqJob(this.orchQueue, state.orchestratorJobId);
    }

    await this.processMonitor.update(processId, {
      status: 'paused',
      currentJobId: null,
      currentQueue: null,
    });

    console.log(`\n  ⏸  Proceso "${processId}" pausado.`);
    if (state.currentStep) console.log(`  Reanudará desde: ${state.currentStep}`);
    console.log('');
    process.exit(0);
  }
}

// ── Resume ────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'resume',
  description: 'Reanuda un proceso pausado',
  arguments: '<processId>',
})
export class ProcessResumeCommand extends CommandRunner {
  constructor(
    private readonly processMonitor: ProcessMonitorService,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const processId = passedParam[0];
    const state = await this.processMonitor.getById(processId);

    if (!state) {
      console.error(`\n  ✗ Proceso "${processId}" no encontrado.\n`);
      process.exit(1);
    }

    if (state.status !== 'paused') {
      console.error(`\n  ✗ Proceso no está pausado (estado: ${state.status}).\n`);
      process.exit(1);
    }

    // If outputDir is set, pdf-to-md already completed — resume from llm step.
    // Otherwise re-run from pdf-to-md with the same processId (overrideJobId).
    let jobData: Record<string, any>;
    let resumeLabel: string;

    if (state.outputDir) {
      jobData = { resumeJobId: processId };
      resumeLabel = 'Reanudando desde extracción LLM';
    } else {
      if (!state.pdfUrl) {
        console.error('\n  ✗ No hay pdfUrl guardado para reanudar desde el inicio.\n');
        process.exit(1);
      }
      jobData = { pdfUrl: state.pdfUrl, overrideJobId: processId };
      resumeLabel = 'Reanudando desde conversión PDF';
    }

    const payload: StateJobPayload = {
      sessionId: state.sessionId,
      channel: state.channel as 'cli' | 'web',
      channelId: state.channelId,
      data: jobData,
    };

    const job = await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);

    await this.processMonitor.update(processId, {
      status: 'running',
      orchestratorJobId: job.id!,
    });

    console.log(`\n  ▶  ${resumeLabel}`);
    console.log(`  Proceso:  ${processId}`);
    console.log(`  Job:      ${job.id}`);
    console.log('');
    process.exit(0);
  }
}

// ── Cancel ────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'cancel',
  description: 'Cancela un proceso y elimina sus workers activos',
  arguments: '<processId>',
})
export class ProcessCancelCommand extends CommandRunner {
  constructor(
    private readonly processMonitor: ProcessMonitorService,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const processId = passedParam[0];
    const state = await this.processMonitor.getById(processId);

    if (!state) {
      console.error(`\n  ✗ Proceso "${processId}" no encontrado.\n`);
      process.exit(1);
    }

    if (state.status === 'cancelled') {
      console.log(`\n  El proceso ya está cancelado.\n`);
      process.exit(0);
    }

    if (state.currentJobId && state.currentQueue) {
      const queue = resolveQueue(state.currentQueue, this.orchQueue, this.pdfQueue, this.llmQueue);
      if (queue) {
        await cancelBullMqJob(queue, state.currentJobId);
      }
    }

    if (state.orchestratorJobId) {
      await cancelBullMqJob(this.orchQueue, state.orchestratorJobId);
    }

    await this.processMonitor.update(processId, {
      status: 'cancelled',
      currentJobId: null,
      currentQueue: null,
    });

    console.log(`\n  ✓ Proceso "${processId}" cancelado.\n`);
    process.exit(0);
  }
}

// ── Dedup ─────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'dedup',
  description: 'Deduplica items extraídos de un proceso finalizado',
  arguments: '<processId>',
})
export class ProcessDedupCommand extends CommandRunner {
  async run(passedParam: string[]): Promise<void> {
    try {
      const processId = passedParam[0];
      if (!processId) {
        console.error('\n  ✗ Uso: process dedup <processId>\n');
        process.exit(1);
      }

      const outPath = process.env.OUT_PATH ?? 'out';
      const checkpointDir = path.resolve(process.cwd(), outPath, processId, 'extraction');
      const itemsPath = path.join(checkpointDir, 'items.json');
      const checkpointPath = path.join(checkpointDir, 'checkpoint.json');

      let items: SpecbookItem[];
      try {
        items = JSON.parse(await fs.readFile(itemsPath, 'utf-8')) as SpecbookItem[];
      } catch {
        console.error(`\n  ✗ items.json no encontrado en:\n    ${itemsPath}\n`);
        process.exit(1);
      }

      const before = items.length;
      const deduped = deduplicateItems(items);
      const removed = before - deduped.length;

      if (removed === 0) {
        console.log(`\n  ✓ Sin duplicados (${before} items).\n`);
        process.exit(0);
      }

      const tmpItems = `${itemsPath}.tmp`;
      await fs.writeFile(tmpItems, JSON.stringify(deduped, null, 2), 'utf-8');
      await fs.rename(tmpItems, itemsPath);

      try {
        const checkpoint = JSON.parse(
          await fs.readFile(checkpointPath, 'utf-8'),
        ) as ExtractionCheckpoint;
        checkpoint.extractedItemsCount = deduped.length;
        checkpoint.savedAt = new Date().toISOString();
        const tmpChk = `${checkpointPath}.tmp`;
        await fs.writeFile(tmpChk, JSON.stringify(checkpoint, null, 2), 'utf-8');
        await fs.rename(tmpChk, checkpointPath);
      } catch {
        // checkpoint update not critical
      }

      console.log(`
  ✓ Deduplicación completa
  Proceso:   ${processId}
  Antes:     ${before} items
  Después:   ${deduped.length} items
  Removidos: ${removed} duplicados
`);
      process.exit(0);
    } catch (err) {
      console.error(`\n  ✗ Error inesperado: ${(err as Error).message}\n`);
      process.exit(1);
    }
  }
}

// ── Parent ────────────────────────────────────────────────────────────────────

@Command({
  name: 'process',
  description: 'Gestiona procesos del process monitor',
  subCommands: [
    ProcessListCommand,
    ProcessStatusCommand,
    ProcessPauseCommand,
    ProcessResumeCommand,
    ProcessCancelCommand,
    ProcessDedupCommand,
  ],
})
export class ProcessCommand extends CommandRunner {
  async run(): Promise<void> {
    console.log(`
  Uso: process <subcomando> [opciones]

  Subcomandos:
    list                    Lista todos los procesos registrados
    status <processId>      Muestra estado detallado de un proceso
    pause <processId>       Pausa un proceso (cancela worker actual)
    resume <processId>      Reanuda un proceso pausado
    cancel <processId>      Cancela definitivamente un proceso
    dedup <processId>       Deduplica items extraídos (merge por itemId)
`);
    process.exit(0);
  }
}
