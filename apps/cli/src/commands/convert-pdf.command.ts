import { Command, CommandRunner, Option } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { PDF_TO_MD_QUEUE, StateJobPayload } from 'sbr/core';
import { ConfigService } from '@nestjs/config';

interface ConvertPdfOptions {
  singleFile?: boolean;
}

const BAR_WIDTH = 35;

function renderBar(percentage: number, step: string): void {
  const filled = Math.round((percentage / 100) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  const pct = String(percentage).padStart(3);
  process.stdout.write(`\r  [${bar}] ${pct}%  ${step.padEnd(50)}`);
}

@Command({
  name: 'convert-pdf',
  description: 'Convierte un PDF a Markdown usando el worker',
  arguments: '<pdfPath>',
})
export class ConvertPdfCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfToMdQueue: Queue,
  ) {
    super();
  }

  @Option({ flags: '--single-file', description: 'Combinar todas las páginas en un solo archivo Markdown' })
  parseSingleFile(): boolean {
    return true;
  }

  async run(passedParam: string[], options?: ConvertPdfOptions): Promise<void> {
    const pdfPath = passedParam.join(' ');
    const singleFile = options?.singleFile ?? false;

    const connection = {
      host: this.configService.get<string>('REDIS_HOST', 'localhost'),
      port: this.configService.get<number>('REDIS_PORT', 6379),
    };

    const queueEvents = new QueueEvents(PDF_TO_MD_QUEUE, { connection });

    const payload: StateJobPayload = {
      sessionId: crypto.randomUUID(),
      channel: 'cli',
      channelId: crypto.randomUUID(),
      data: { filePath: pdfPath, singleFile },
    };

    console.log(`\n  Convirtiendo PDF…\n`);
    const job = await this.pdfToMdQueue.add(PDF_TO_MD_QUEUE, payload);

    renderBar(0, 'Esperando worker…');

    await new Promise<void>((resolve, reject) => {
      queueEvents.on('progress', ({ jobId, data }) => {
        if (jobId !== job.id) return;
        const { percentage, step } = data as { percentage: number; step: string };
        renderBar(percentage, step);
      });

      queueEvents.on('completed', ({ jobId, returnvalue }) => {
        if (jobId !== job.id) return;
        process.stdout.write('\n');

        try {
          const result = JSON.parse(returnvalue) as {
            outputDir?: string;
            totalPages?: number;
          };
          console.log(`\n  ✓ Conversión completada`);
          if (result.outputDir) console.log(`  Directorio de salida: ${result.outputDir}`);
          if (result.totalPages) console.log(`  Páginas procesadas:   ${result.totalPages}`);
        } catch {
          console.log(`\n  ✓ Conversión completada`);
        }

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
