import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { LLM_QUEUE, StateJobPayload } from 'sbr/core';
import { DataExtractionService } from 'sbr/data-extraction';

@Processor(LLM_QUEUE, { lockDuration: 300_000 }) // 5 min — LLM calls can exceed default 30s
export class LlmProcessor extends WorkerHost {
  private readonly logger = new Logger(LlmProcessor.name);

  constructor(private readonly dataExtractionService: DataExtractionService) {
    super();
  }

  async process(job: Job<StateJobPayload>): Promise<any> {
    const { outputDir, sourceFile, pageRanges } = job.data.data as {
      outputDir: string;
      sourceFile?: string;
      pageRanges?: string;
    };

    return this.dataExtractionService.extract(
      outputDir,
      sourceFile ?? '',
      (percentage, message) => {
        job
          .updateProgress({ percentage, step: message ?? 'Extrayendo datos...' })
          .catch((e: Error) => this.logger.warn(`updateProgress failed: ${e.message}`));
      },
      pageRanges,
    );
  }
}
