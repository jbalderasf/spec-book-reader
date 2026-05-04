import { Command, CommandRunner, Option } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { MARKITDOWN_QUEUE, StateJobPayload } from 'sbr/core';
import { ConfigService } from '@nestjs/config';

interface ConvertPdfMarkitdownOptions {
  singleFile?: boolean;
  extractImages?: boolean;
}

const BAR_WIDTH = 35;

function renderBar(percentage: number, step: string): void {
  const filled = Math.round((percentage / 100) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  const pct = String(percentage).padStart(3);
  process.stdout.write(`\r  [${bar}] ${pct}%  ${step.padEnd(50)}`);
}

@Command({
  name: 'convert-pdf-markitdown',
  description: 'Convierte un PDF a Markdown usando MarkItDown',
  arguments: '<pdfPath>',
})
export class ConvertPdfMarkitdownCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(MARKITDOWN_QUEUE) private readonly markitdownQueue: Queue,
  ) {
    super();
  }

  @Option({ flags: '--single-file', description: 'Combinar todas las páginas en un solo archivo Markdown' })
  parseSingleFile(): boolean {
    return true;
  }

  @Option({ flags: '--extract-images', description: 'Extraer imágenes embebidas al directorio images/' })
  parseExtractImages(): boolean {
    return true;
  }

  async run(passedParam: string[], options?: ConvertPdfMarkitdownOptions): Promise<void> {
    const pdfPath = passedParam.join(' ');
    const singleFile = options?.singleFile ?? false;
    const extractImages = options?.extractImages ?? false;

    const connection = {
      host: this.configService.get<string>('REDIS_HOST', 'localhost'),
      port: this.configService.get<number>('REDIS_PORT', 6379),
      password: this.configService.get<string>('REDIS_PASSWORD'),
    };

    const queueEvents = new QueueEvents(MARKITDOWN_QUEUE, { connection });

    const payload: StateJobPayload = {
      sessionId: crypto.randomUUID(),
      channel: 'cli',
      channelId: crypto.randomUUID(),
      data: { filePath: pdfPath, singleFile, extractImages },
    };

    console.log(`\n  Convirtiendo PDF con MarkItDown…\n`);
    const job = await this.markitdownQueue.add(MARKITDOWN_QUEUE, payload);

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
            outputFile?: string;
            outputDir?: string;
            imagesDir?: string;
            totalPages?: number;
          };
          console.log(`\n  ✓ Conversión completada`);
          if (result.outputFile) console.log(`  Archivo de salida:    ${result.outputFile}`);
          if (result.outputDir) console.log(`  Directorio de salida: ${result.outputDir}`);
          if (result.imagesDir) console.log(`  Imágenes extraídas:   ${result.imagesDir}`);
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
