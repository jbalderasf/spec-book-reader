import { Command, CommandRunner, Option, SubCommand } from 'nest-commander';
import { ProcessMonitorService, ProcessStatus } from 'sbr/process-monitor';

const STATUS_ICON: Record<ProcessStatus, string> = {
  pending: '⏳',
  running: '▶',
  paused: '⏸',
  cancelled: '✗',
  completed: '✓',
  failed: '✗',
};

function formatAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.round(ms / 3_600_000)}h`;
}

// ── List ──────────────────────────────────────────────────────────────────────

interface ListOptions {
  status?: string;
}

@SubCommand({ name: 'list', description: 'Muestra procesos activos desde el process monitor' })
export class JobsListCommand extends CommandRunner {
  constructor(private readonly processMonitor: ProcessMonitorService) {
    super();
  }

  @Option({ flags: '-s, --status <status>', description: 'Filtrar por estado (running|paused|completed|failed|cancelled)' })
  parseStatus(val: string): string {
    return val;
  }

  async run(_: string[], options?: ListOptions): Promise<void> {
    const all = await this.processMonitor.getAll();
    const filtered = options?.status
      ? all.filter((p) => p.status === options.status)
      : all.filter((p) => p.status === 'running' || p.status === 'paused');

    if (filtered.length === 0) {
      console.log('\n  (sin procesos activos)\n');
      process.exit(0);
    }

    console.log(`\n  ${'ID'.padEnd(38)} ${'Estado'.padEnd(12)} ${'Paso'.padEnd(14)} Edad`);
    console.log(`  ${'─'.repeat(74)}`);

    for (const p of filtered) {
      const icon = STATUS_ICON[p.status] ?? '?';
      const step = p.currentStep ?? '-';
      const age = formatAge(p.createdAt);
      console.log(
        `  ${p.processId.padEnd(38)} ${(icon + ' ' + p.status).padEnd(12)} ${step.padEnd(14)} ${age}`,
      );
    }

    console.log('');
    process.exit(0);
  }
}

// ── Pause ─────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'pause',
  description: 'Pausa una cola vía RabbitMQ Management UI',
  arguments: '<queue>',
})
export class JobsPauseCommand extends CommandRunner {
  async run(passedParam: string[]): Promise<void> {
    console.log(`\n  Para pausar la cola "${passedParam[0]}", usa RabbitMQ Management UI:`);
    console.log(`  http://localhost:15672  →  Queues → ${passedParam[0]} → Actions → Suspend\n`);
    process.exit(0);
  }
}

// ── Resume ────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'resume',
  description: 'Reanuda una cola vía RabbitMQ Management UI',
  arguments: '<queue>',
})
export class JobsResumeCommand extends CommandRunner {
  async run(passedParam: string[]): Promise<void> {
    console.log(`\n  Para reanudar la cola "${passedParam[0]}", usa RabbitMQ Management UI:`);
    console.log(`  http://localhost:15672  →  Queues → ${passedParam[0]} → Actions → Resume\n`);
    process.exit(0);
  }
}

// ── Cancel ────────────────────────────────────────────────────────────────────

interface CancelOptions {
  queue: string;
}

@SubCommand({
  name: 'cancel',
  description: 'Cancela un proceso por processId',
  arguments: '<processId>',
})
export class JobsCancelCommand extends CommandRunner {
  constructor(private readonly processMonitor: ProcessMonitorService) {
    super();
  }

  @Option({
    flags: '-q, --queue <name>',
    description: 'Ignorado — solo por compatibilidad',
  })
  parseQueue(val: string): string {
    return val;
  }

  async run(passedParam: string[], _options?: CancelOptions): Promise<void> {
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

    await this.processMonitor.update(processId, {
      status: 'cancelled',
      currentJobId: null,
      currentQueue: null,
    });

    console.log(`\n  ✓ Proceso "${processId}" cancelado.\n`);
    process.exit(0);
  }
}

// ── Drain ─────────────────────────────────────────────────────────────────────

@SubCommand({
  name: 'drain',
  description: 'Vacía mensajes en espera vía RabbitMQ Management UI',
  arguments: '[queue]',
})
export class JobsDrainCommand extends CommandRunner {
  async run(passedParam: string[]): Promise<void> {
    const queue = passedParam[0] ?? 'todas las colas';
    console.log(`\n  Para vaciar "${queue}", usa RabbitMQ Management UI:`);
    console.log(`  http://localhost:15672  →  Queues → <cola> → Actions → Purge\n`);
    process.exit(0);
  }
}

// ── Parent ────────────────────────────────────────────────────────────────────

@Command({
  name: 'jobs',
  description: 'Gestiona jobs y colas de RabbitMQ',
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
    list              Lista procesos activos/pausados
    cancel <id>       Cancela un proceso por ID
    pause <queue>     Instrucciones para pausar una cola (Management UI)
    resume <queue>    Instrucciones para reanudar una cola (Management UI)
    drain [queue]     Instrucciones para vaciar una cola (Management UI)

  RabbitMQ Management UI: http://localhost:15672
`);
    process.exit(0);
  }
}
