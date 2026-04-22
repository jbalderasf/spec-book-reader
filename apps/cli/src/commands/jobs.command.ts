import { Command, CommandRunner, Option, SubCommand } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE } from 'sbr/core';

type JobStatus = 'active' | 'waiting' | 'delayed' | 'paused' | 'failed' | 'completed';

const ALL_QUEUES = [ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE] as const;
const LIVE_STATUSES: JobStatus[] = ['active', 'waiting', 'delayed', 'paused'];

function formatAge(timestamp: number): string {
  const ms = Date.now() - timestamp;
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.round(ms / 3_600_000)}h`;
}

function resolveQueue(
  name: string,
  orchQueue: Queue,
  pdfQueue: Queue,
  llmQueue: Queue,
): Queue | null {
  const map: Record<string, Queue> = {
    [ORCHESTRATOR_QUEUE]: orchQueue,
    [PDF_TO_MD_QUEUE]: pdfQueue,
    [LLM_QUEUE]: llmQueue,
  };
  return map[name] ?? null;
}

// ── List ──────────────────────────────────────────────────────────────────────

interface ListOptions {
  queue?: string;
  all?: boolean;
}

@SubCommand({ name: 'list', description: 'Muestra jobs activos en todas las colas' })
export class JobsListCommand extends CommandRunner {
  constructor(
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  @Option({ flags: '-q, --queue <name>', description: 'Filtrar por cola (orchestrator|pdf-to-md|llm)' })
  parseQueue(val: string): string {
    return val;
  }

  @Option({ flags: '-a, --all', description: 'Incluir jobs completados y fallidos' })
  parseAll(): boolean {
    return true;
  }

  async run(_: string[], options?: ListOptions): Promise<void> {
    const queues: Record<string, Queue> = {
      [ORCHESTRATOR_QUEUE]: this.orchQueue,
      [PDF_TO_MD_QUEUE]: this.pdfQueue,
      [LLM_QUEUE]: this.llmQueue,
    };

    const statuses: JobStatus[] = options?.all
      ? ['active', 'waiting', 'delayed', 'paused', 'failed', 'completed']
      : LIVE_STATUSES;

    const targets = options?.queue ? [options.queue] : ALL_QUEUES;

    for (const name of targets) {
      const queue = queues[name];
      if (!queue) {
        console.error(`  Cola desconocida: ${name}`);
        continue;
      }

      const [isPaused, workers, jobs] = await Promise.all([
        queue.isPaused(),
        queue.getWorkers(),
        queue.getJobs(statuses, 0, 100),
      ]);

      const pauseLabel = isPaused ? ' [PAUSADA]' : '';
      console.log(`\nCola: ${name}${pauseLabel}  |  Workers: ${workers.length}`);

      if (jobs.length === 0) {
        console.log('  (vacía)');
        continue;
      }

      console.log(`  ${'ID'.padEnd(24)} ${'Estado'.padEnd(12)} ${'Prog'.padEnd(8)} Edad`);
      console.log(`  ${'─'.repeat(54)}`);

      for (const job of jobs) {
        const state = await job.getState();
        const progress = typeof job.progress === 'number' ? `${job.progress}%` : '-';
        const age = formatAge(job.timestamp);
        const failSuffix = state === 'failed' ? `  ✗ ${(job.failedReason ?? '').slice(0, 40)}` : '';
        console.log(
          `  ${(job.id ?? '').padEnd(24)} ${state.padEnd(12)} ${progress.padEnd(8)} ${age}${failSuffix}`,
        );
      }
    }

    console.log('');
    process.exit(0);
  }
}

// ── Pause ─────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'pause',
  description: 'Pausa una cola (workers dejan de tomar nuevos jobs)',
  arguments: '<queue>',
})
export class JobsPauseCommand extends CommandRunner {
  constructor(
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const name = passedParam[0];
    const queue = resolveQueue(name, this.orchQueue, this.pdfQueue, this.llmQueue);
    if (!queue) {
      console.error(`  Cola desconocida: ${name}. Opciones: orchestrator | pdf-to-md | llm`);
      process.exit(1);
    }

    await queue.pause();
    console.log(`\n  ⏸  Cola "${name}" pausada.\n`);
    process.exit(0);
  }
}

// ── Resume ────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'resume',
  description: 'Reanuda una cola pausada',
  arguments: '<queue>',
})
export class JobsResumeCommand extends CommandRunner {
  constructor(
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const name = passedParam[0];
    const queue = resolveQueue(name, this.orchQueue, this.pdfQueue, this.llmQueue);
    if (!queue) {
      console.error(`  Cola desconocida: ${name}. Opciones: orchestrator | pdf-to-md | llm`);
      process.exit(1);
    }

    await queue.resume();
    console.log(`\n  ▶  Cola "${name}" reanudada.\n`);
    process.exit(0);
  }
}

// ── Cancel ────────────────────────────────────────────────────────────────────

interface CancelOptions {
  queue: string;
  force?: boolean;
}

@SubCommand({
  name: 'cancel',
  description: 'Cancela y elimina un job específico',
  arguments: '<jobId>',
})
export class JobsCancelCommand extends CommandRunner {
  constructor(
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  @Option({
    flags: '-q, --queue <name>',
    description: 'Cola donde buscar el job (requerido)',
    required: true,
  })
  parseQueue(val: string): string {
    return val;
  }

  @Option({
    flags: '-f, --force',
    description: 'Forzar eliminación aunque el job esté bloqueado (borra el lock en Redis)',
  })
  parseForce(): boolean {
    return true;
  }

  async run(passedParam: string[], options: CancelOptions): Promise<void> {
    const jobId = passedParam[0];
    const queue = resolveQueue(options.queue, this.orchQueue, this.pdfQueue, this.llmQueue);
    if (!queue) {
      console.error(`  Cola desconocida: ${options.queue}`);
      process.exit(1);
    }

    const job = await queue.getJob(jobId);
    if (!job) {
      console.error(`  Job "${jobId}" no encontrado en "${options.queue}".`);
      process.exit(1);
    }

    try {
      if (options.force) {
        const client = await (queue as any).client;
        const lockKey = `bull:${options.queue}:${jobId}:lock`;
        await client.del(lockKey);
      }
      await job.remove();
      console.log(`\n  ✓ Job "${jobId}" eliminado de "${options.queue}".\n`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`\n  ✗ No se pudo eliminar "${jobId}": ${msg}\n`);
      process.exit(1);
    }

    process.exit(0);
  }
}

// ── Drain ─────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'drain',
  description: 'Elimina todos los jobs en espera de una cola (o todas si no se especifica)',
  arguments: '[queue]',
})
export class JobsDrainCommand extends CommandRunner {
  constructor(
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const name = passedParam[0];
    const queues: Record<string, Queue> = {
      [ORCHESTRATOR_QUEUE]: this.orchQueue,
      [PDF_TO_MD_QUEUE]: this.pdfQueue,
      [LLM_QUEUE]: this.llmQueue,
    };

    const targets = name ? [name] : [...ALL_QUEUES];

    for (const n of targets) {
      const q = queues[n];
      if (!q) {
        console.error(`  Cola desconocida: ${n}`);
        continue;
      }
      await q.drain();
      console.log(`  ✓ Cola "${n}" vaciada (waiting + delayed eliminados).`);
    }

    console.log('');
    process.exit(0);
  }
}

// ── Parent ────────────────────────────────────────────────────────────────────

@Command({
  name: 'jobs',
  description: 'Gestiona jobs y colas de BullMQ',
  subCommands: [
    JobsListCommand,
    JobsPauseCommand,
    JobsResumeCommand,
    JobsCancelCommand,
    JobsDrainCommand,
  ],
})
export class JobsCommand extends CommandRunner {
  async run(): Promise<void> {
    console.log(`
  Uso: jobs <subcomando> [opciones]

  Subcomandos:
    list              Lista jobs activos en todas las colas
    pause <queue>     Pausa una cola
    resume <queue>    Reanuda una cola pausada
    cancel <jobId>    Cancela y elimina un job (-q <queue> requerido)
    drain [queue]     Vacía jobs en espera (todas las colas si se omite)

  Colas disponibles: orchestrator | pdf-to-md | llm
`);
    process.exit(0);
  }
}
