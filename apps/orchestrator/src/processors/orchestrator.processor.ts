import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue, QueueEvents } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import * as path from 'path';
import { randomUUID } from 'crypto';
import {
  ORCHESTRATOR_QUEUE,
  PDF_TO_MD_QUEUE,
  MARKITDOWN_QUEUE,
  LLM_QUEUE,
  StateJobPayload,
} from 'sbr/core';
import { ProcessMonitorService } from 'sbr/process-monitor';

@Processor(ORCHESTRATOR_QUEUE)
export class OrchestratorProcessor extends WorkerHost {
  private readonly logger = new Logger(OrchestratorProcessor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfToMdQueue: Queue,
    @InjectQueue(MARKITDOWN_QUEUE) private readonly markitdownQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<StateJobPayload>): Promise<any> {
    const { pdfUrl, resumeJobId, overrideJobId, converterType, pageRanges } = job.data.data as {
      pdfUrl?: string;
      resumeJobId?: string;
      overrideJobId?: string;
      converterType?: 'pdf-to-md' | 'markitdown';
      pageRanges?: string;
    };

    const effectiveConverter =
      converterType ?? this.configService.get<string>('PDF_CONVERTER_TYPE', 'pdf-to-md');
    const useMarkitdown = effectiveConverter === 'markitdown';
    const converterQueue = useMarkitdown ? this.markitdownQueue : this.pdfToMdQueue;
    const converterQueueName = useMarkitdown ? MARKITDOWN_QUEUE : PDF_TO_MD_QUEUE;

    let processId: string;
    let outputDir: string;
    let sourceFile: string | undefined;

    if (resumeJobId) {
      processId = resumeJobId;
      outputDir = path.resolve(
        process.cwd(),
        this.configService.get('OUT_PATH', 'out'),
        processId,
      );
      this.logger.log(`[OrchestratorProcessor] Resume mode: processId="${processId}"`);

      await this.processMonitor
        .update(processId, { status: 'running', orchestratorJobId: job.id! })
        .catch((e: Error) => this.logger.warn(`processMonitor.update failed: ${e.message}`));
    } else {
      if (!pdfUrl) throw new Error('pdfUrl is required for fresh extraction');

      processId = overrideJobId ?? randomUUID();
      this.logger.log(`[OrchestratorProcessor] Fresh extraction: processId="${processId}"`);

      const existing = await this.processMonitor.getById(processId).catch(() => null);
      if (existing) {
        await this.processMonitor
          .update(processId, {
            status: 'running',
            orchestratorJobId: job.id!,
            currentStep: null,
            currentJobId: null,
            currentQueue: null,
          })
          .catch((e: Error) => this.logger.warn(`processMonitor.update failed: ${e.message}`));
      } else {
        await this.processMonitor
          .save({
            processId,
            orchestratorJobId: job.id!,
            status: 'running',
            currentStep: null,
            currentJobId: null,
            currentQueue: null,
            pdfUrl,
            sessionId: job.data.sessionId,
            channel: job.data.channel,
            channelId: job.data.channelId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
          .catch((e: Error) => this.logger.warn(`processMonitor.save failed: ${e.message}`));
      }

      try {
        const converterData: Record<string, unknown> = { filePath: pdfUrl, jobId: processId };

        const step1Result = await this.runStep(
          job,
          converterQueue,
          { ...job.data, data: converterData },
          'Procesando archivo pdf...',
          async (childJobId) => {
            await this.processMonitor
              .update(processId, {
                currentStep: 'pdf-to-md',
                currentJobId: childJobId,
                currentQueue: converterQueueName,
              })
              .catch((e: Error) => this.logger.warn(`processMonitor.update failed: ${e.message}`));
          },
        );

        outputDir = step1Result.outputDir;
        sourceFile = pdfUrl;

        await this.processMonitor
          .update(processId, { outputDir, currentJobId: null, currentQueue: null })
          .catch((e: Error) => this.logger.warn(`processMonitor.update failed: ${e.message}`));
      } catch (err) {
        await this.processMonitor
          .update(processId, {
            status: 'failed',
            error: err instanceof Error ? err.message : String(err),
          })
          .catch(() => {});
        throw err;
      }
    }

    try {
      const llmData: Record<string, unknown> = { outputDir, sourceFile };
      if (pageRanges) llmData.pageRanges = pageRanges;

      const step2Result = await this.runStep(
        job,
        this.llmQueue,
        { ...job.data, data: llmData },
        'Extrayendo datos...',
        async (childJobId) => {
          await this.processMonitor
            .update(processId, {
              currentStep: 'llm',
              currentJobId: childJobId,
              currentQueue: LLM_QUEUE,
              outputDir,
            })
            .catch((e: Error) => this.logger.warn(`processMonitor.update failed: ${e.message}`));
        },
      );

      await this.processMonitor
        .update(processId, {
          status: 'completed',
          currentStep: null,
          currentJobId: null,
          currentQueue: null,
        })
        .catch((e: Error) => this.logger.warn(`processMonitor.update failed: ${e.message}`));

      return step2Result;
    } catch (err) {
      await this.processMonitor
        .update(processId, {
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        })
        .catch(() => {});
      throw err;
    }
  }

  private async runStep(
    parentJob: Job<StateJobPayload>,
    queue: Queue,
    payload: StateJobPayload,
    stepLabel: string,
    onChildJobCreated?: (childJobId: string) => Promise<void>,
  ): Promise<any> {
    const connection = {
      host: this.configService.get<string>('REDIS_HOST', 'localhost'),
      port: this.configService.get<number>('REDIS_PORT', 6379),
    };

    const queueEvents = new QueueEvents(queue.name, { connection });
    const childJob = await queue.add(queue.name, payload);

    if (onChildJobCreated) {
      await onChildJobCreated(childJob.id!).catch((e: Error) =>
        this.logger.warn(`onChildJobCreated callback failed: ${e.message}`),
      );
    }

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
