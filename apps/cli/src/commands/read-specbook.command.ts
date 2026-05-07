import { Command, CommandRunner, Option } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { existsSync } from 'fs';
import * as path from 'path';
import { ORCHESTRATOR_QUEUE, StateJobPayload } from 'sbr/core';
import { ConfigService } from '@nestjs/config';

const BAR_WIDTH = 30;

function renderStep(step: string, percentage: number): void {
  const filled = Math.round((percentage / 100) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  const pct = String(percentage).padStart(3);
  process.stdout.write(`\r  ${step.padEnd(35)} [${bar}] ${pct}%`);
}

interface ReadSpecbookOptions {
  id?: string;
  converter?: 'pdf-to-md' | 'markitdown';
  pageRanges?: string;
}

@Command({
  name: 'read-specbook',
  description: 'Lee un libro de especificaciones desde una URL de PDF',
  arguments: '[pdfUrl]',
})
export class ReadSpecbookCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchestratorQueue: Queue,
  ) {
    super();
  }

  @Option({
    flags: '--id <jobId>',
    description: 'ID de proceso existente a reanudar',
  })
  parseId(val: string): string {
    return val;
  }

  @Option({
    flags: '--converter <type>',
    description: 'Converter PDF a usar: pdf-to-md o markitdown (default: PDF_CONVERTER_TYPE env var)',
  })
  parseConverter(val: string): 'pdf-to-md' | 'markitdown' {
    if (val !== 'pdf-to-md' && val !== 'markitdown') {
      throw new Error(`Converter inválido: "${val}". Opciones: pdf-to-md, markitdown`);
    }
    return val;
  }

  @Option({
    flags: '--page-ranges <ranges>',
    description: 'Rangos de páginas a extraer, ej: "1-10,25-30". Sobreescribe EXTRACT_PAGE_RANGES del .env',
  })
  parsePageRanges(val: string): string {
    return val;
  }

  async run(passedParam: string[], options?: ReadSpecbookOptions): Promise<void> {
    const pdfUrl = passedParam[0];
    const resumeId = options?.id;
    const converterType =
      options?.converter ??
      (this.configService.get<string>('PDF_CONVERTER_TYPE', 'pdf-to-md') as 'pdf-to-md' | 'markitdown');
    const pageRanges = options?.pageRanges;

    let jobData: Record<string, any>;
    let displayLabel: string;

    const converterFields = converterType !== 'pdf-to-md' ? { converterType } : {};
    const pageRangesField = pageRanges ? { pageRanges } : {};

    if (resumeId) {
      const outBase = path.resolve(process.cwd(), this.configService.get('OUT_PATH', 'out'));
      const checkpointPath = path.join(outBase, resumeId, 'extraction', 'checkpoint.json');

      if (existsSync(checkpointPath)) {
        displayLabel = `Reanudando proceso: ${resumeId}`;
        jobData = { resumeJobId: resumeId, ...pageRangesField };
      } else if (pdfUrl) {
        console.log(`\n  No existe checkpoint para "${resumeId}". Reiniciando proceso desde PDF.\n`);
        displayLabel = `Procesando: ${pdfUrl}`;
        jobData = { pdfUrl, overrideJobId: resumeId, ...converterFields, ...pageRangesField };
      } else {
        console.error(
          `\n  ✗ No existe checkpoint para el ID "${resumeId}". Proporciona también el archivo PDF.\n`,
        );
        return;
      }
    } else if (pdfUrl) {
      const processId = crypto.randomUUID();
      displayLabel = `Procesando: ${pdfUrl}`;
      jobData = { pdfUrl, overrideJobId: processId, ...converterFields, ...pageRangesField };
    } else {
      console.error('\n  ✗ Proporciona el archivo PDF o un ID de proceso con --id\n');
      process.exitCode = 1;
      return;
    }

    const connection = {
      host: this.configService.get<string>('REDIS_HOST', 'localhost'),
      port: this.configService.get<number>('REDIS_PORT', 6379),
    };

    const queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });

    const payload: StateJobPayload = {
      sessionId: crypto.randomUUID(),
      channel: 'cli',
      channelId: crypto.randomUUID(),
      data: jobData,
    };

    console.log(`\n  ${displayLabel}\n`);
    const job = await this.orchestratorQueue.add(ORCHESTRATOR_QUEUE, payload);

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
            items?: unknown[];
            pagesProcessed?: number;
            skippedPages?: number;
          };
          console.log(`\n  ✓ Procesamiento completado`);
          if (result.outputDir) console.log(`  Directorio:  ${result.outputDir}`);
          if (result.totalPages) console.log(`  Páginas:     ${result.totalPages}`);
          if (result.items !== undefined) console.log(`  Items:       ${result.items.length}`);
          if (result.pagesProcessed !== undefined)
            console.log(`  Procesadas:  ${result.pagesProcessed}`);
          if (result.skippedPages !== undefined)
            console.log(`  Omitidas:    ${result.skippedPages}`);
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
