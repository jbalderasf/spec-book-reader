import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue, QueueEvents } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import {
  ORCHESTRATOR_QUEUE,
  PDF_TO_MD_QUEUE,
  LLM_QUEUE,
  StateJobPayload,
} from 'sbr/core';

@Processor(ORCHESTRATOR_QUEUE)
export class OrchestratorProcessor extends WorkerHost {
  private readonly logger = new Logger(OrchestratorProcessor.name);

  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfToMdQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<StateJobPayload>): Promise<any> {
    const { pdfUrl } = job.data.data as { pdfUrl: string };

    const step1Result = await this.runStep(
      job,
      this.pdfToMdQueue,
      { ...job.data, data: { filePath: pdfUrl } },
      'Procesando archivo pdf...',
    );

    // Step 2: LLM extraction (pendiente de implementación)
    // const step2Result = await this.runStep(
    //   job,
    //   this.llmQueue,
    //   { ...job.data, data: { outputDir: step1Result.outputDir } },
    //   'Extrayendo datos...',
    // );

    return step1Result;
  }

  private async runStep(
    parentJob: Job<StateJobPayload>,
    queue: Queue,
    payload: StateJobPayload,
    stepLabel: string,
  ): Promise<any> {
    const connection = {
      host: this.configService.get<string>('REDIS_HOST', 'localhost'),
      port: this.configService.get<number>('REDIS_PORT', 6379),
    };

    const queueEvents = new QueueEvents(queue.name, { connection });
    const childJob = await queue.add(queue.name, payload);

    queueEvents.on('progress', ({ jobId, data }) => {
      if (jobId !== childJob.id) return;
      const { percentage } = data as { percentage: number };
      parentJob
        .updateProgress({ percentage, step: stepLabel })
        .catch((e: Error) => this.logger.warn(`updateProgress failed: ${e.message}`));
    });

    try {
      return await childJob.waitUntilFinished(queueEvents);
    } finally {
      await queueEvents.close();
    }
  }
}
