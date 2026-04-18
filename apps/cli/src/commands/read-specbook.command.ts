import { Command, CommandRunner } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { ORCHESTRATOR_QUEUE, READ_SPECBOOK_JOB, StateJobPayload } from 'sbr/core';
import { ConfigService } from '@nestjs/config';

const BAR_WIDTH = 30;

function renderStep(step: string, percentage: number): void {
  const filled = Math.round((percentage / 100) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  const pct = String(percentage).padStart(3);
  process.stdout.write(`\r  ${step.padEnd(35)} [${bar}] ${pct}%`);
}

@Command({
  name: 'read-specbook',
  description: 'Lee un libro de especificaciones desde una URL de PDF',
  arguments: '<pdfUrl>',
})
export class ReadSpecbookCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchestratorQueue: Queue,
  ) {
    super();
  }

  async run(passedParam: string[]): Promise<void> {
    const pdfUrl = passedParam.join(' ');

    const connection = {
      host: this.configService.get<string>('REDIS_HOST', 'localhost'),
      port: this.configService.get<number>('REDIS_PORT', 6379),
    };

    const queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });

    const payload: StateJobPayload = {
      sessionId: crypto.randomUUID(),
      channel: 'cli',
      channelId: crypto.randomUUID(),
      data: { pdfUrl },
    };

    console.log(`\n  Procesando: ${pdfUrl}\n`);
    const job = await this.orchestratorQueue.add(READ_SPECBOOK_JOB, payload);

    let currentStep = '';
    renderStep('Iniciando…', 0);

    await new Promise<void>((resolve, reject) => {
      queueEvents.on('progress', ({ jobId, data }) => {
        if (jobId !== job.id) return;
        const { percentage, step } = data as { percentage: number; step: string };

        if (currentStep !== '' && step !== currentStep) {
          process.stdout.write('\n');
        }
        currentStep = step;
        renderStep(step, percentage);
      });

      queueEvents.on('completed', ({ jobId, returnvalue }) => {
        if (jobId !== job.id) return;
        process.stdout.write('\n');

        try {
          const result = JSON.parse(returnvalue) as {
            outputDir?: string;
            totalPages?: number;
          };
          console.log(`\n  ✓ Procesamiento completado`);
          if (result.outputDir) console.log(`  Directorio: ${result.outputDir}`);
          if (result.totalPages) console.log(`  Páginas:    ${result.totalPages}`);
        } catch {
          console.log(`\n  ✓ Procesamiento completado`);
        }
        console.log('');

        void queueEvents.close().then(resolve);
      });

      queueEvents.on('failed', ({ jobId, failedReason }) => {
        if (jobId !== job.id) return;
        process.stdout.write('\n');
        console.error(`\n  ✗ Error: ${failedReason}`);
        void queueEvents.close().then(() => reject(new Error(failedReason)));
      });
    });
  }
}
