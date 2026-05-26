import { Injectable, Logger } from '@nestjs/common';
import {
  RabbitSubscribe,
  AmqpConnection,
  defaultNackErrorHandler,
} from '@golevelup/nestjs-rabbitmq';
import { ConfigService } from '@nestjs/config';

type AmqpMsg = {
  properties: { correlationId?: string; replyTo?: string };
  fields: { routingKey: string };
};
import * as path from 'path';
import { randomUUID } from 'crypto';
import {
  ORCHESTRATOR_QUEUE,
  PDF_TO_MD_QUEUE,
  MARKITDOWN_QUEUE,
  LLM_QUEUE,
  type StateJobPayload,
  JobEventsHelper,
} from 'sbr/core';
import { ProcessMonitorService } from 'sbr/process-monitor';

@Injectable()
export class OrchestratorProcessor {
  private readonly logger = new Logger(OrchestratorProcessor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly amqpConnection: AmqpConnection,
    private readonly jobEvents: JobEventsHelper,
  ) {}

  @RabbitSubscribe({
    exchange: '',
    routingKey: ORCHESTRATOR_QUEUE,
    queue: ORCHESTRATOR_QUEUE,
    queueOptions: {
      durable: true,
      deadLetterExchange: 'dlx',
      deadLetterRoutingKey: `${ORCHESTRATOR_QUEUE}-dlq`,
      arguments: { 'x-max-delivery-count': 3 },
    },
    errorHandler: defaultNackErrorHandler,
  })
  async process(
    payload: StateJobPayload,
    amqpMsg: AmqpMsg,
  ): Promise<void> {
    const orchestratorJobId = amqpMsg.properties.correlationId ?? randomUUID();

    const { pdfUrl, resumeJobId, overrideJobId, converterType, pageRanges } =
      payload.data as {
        pdfUrl?: string;
        resumeJobId?: string;
        overrideJobId?: string;
        converterType?: 'pdf-to-md' | 'markitdown';
        pageRanges?: string;
      };

    const clientId = payload.clientId ?? '__default';

    const effectiveConverter =
      converterType ??
      this.configService.get<string>('PDF_CONVERTER_TYPE', 'pdf-to-md');
    const useMarkitdown = effectiveConverter === 'markitdown';
    const converterQueueName = useMarkitdown
      ? MARKITDOWN_QUEUE
      : PDF_TO_MD_QUEUE;

    let processId: string;
    let outputDir: string;
    let sourceFile: string | undefined;

    if (resumeJobId) {
      processId = resumeJobId;
      outputDir = path.resolve(
        process.cwd(),
        this.configService.get('OUT_PATH', 'out'),
        clientId,
        processId,
      );
      this.logger.log(
        `[OrchestratorProcessor] Resume mode: processId="${processId}"`,
      );

      await this.processMonitor
        .update(processId, { status: 'running', orchestratorJobId })
        .catch((e: Error) =>
          this.logger.warn(`processMonitor.update failed: ${e.message}`),
        );
    } else {
      if (!pdfUrl) throw new Error('pdfUrl is required for fresh extraction');

      processId = overrideJobId ?? randomUUID();
      this.logger.log(
        `[OrchestratorProcessor] Fresh extraction: processId="${processId}"`,
      );

      const existing = await this.processMonitor
        .getById(processId)
        .catch(() => null);
      if (existing) {
        await this.processMonitor
          .update(processId, {
            status: 'running',
            orchestratorJobId,
            currentStep: null,
            currentJobId: null,
            currentQueue: null,
          })
          .catch((e: Error) =>
            this.logger.warn(`processMonitor.update failed: ${e.message}`),
          );
      } else {
        await this.processMonitor
          .save({
            processId,
            orchestratorJobId,
            status: 'running',
            currentStep: null,
            currentJobId: null,
            currentQueue: null,
            pdfUrl,
            sessionId: payload.sessionId,
            channel: payload.channel,
            channelId: payload.channelId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            clientId,
          })
          .catch((e: Error) =>
            this.logger.warn(`processMonitor.save failed: ${e.message}`),
          );
      }

      try {
        const converterData: Record<string, unknown> = {
          filePath: pdfUrl,
          jobId: processId,
        };

        const step1Result = await this.runStep(
          orchestratorJobId,
          converterQueueName,
          { ...payload, data: converterData },
          'Procesando archivo pdf...',
          async (childJobId) => {
            await this.processMonitor
              .update(processId, {
                currentStep: 'pdf-to-md',
                currentJobId: childJobId,
                currentQueue: converterQueueName,
              })
              .catch((e: Error) =>
                this.logger.warn(`processMonitor.update failed: ${e.message}`),
              );
          },
        );

        outputDir = step1Result.outputDir;
        sourceFile = pdfUrl;

        await this.processMonitor
          .update(processId, {
            outputDir,
            currentJobId: null,
            currentQueue: null,
          })
          .catch((e: Error) =>
            this.logger.warn(`processMonitor.update failed: ${e.message}`),
          );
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
        orchestratorJobId,
        LLM_QUEUE,
        { ...payload, data: llmData },
        'Extrayendo datos...',
        async (childJobId) => {
          await this.processMonitor
            .update(processId, {
              currentStep: 'llm',
              currentJobId: childJobId,
              currentQueue: LLM_QUEUE,
              outputDir,
            })
            .catch((e: Error) =>
              this.logger.warn(`processMonitor.update failed: ${e.message}`),
            );
        },
      );

      await this.processMonitor
        .update(processId, {
          status: 'completed',
          currentStep: null,
          currentJobId: null,
          currentQueue: null,
        })
        .catch((e: Error) =>
          this.logger.warn(`processMonitor.update failed: ${e.message}`),
        );

      await this.jobEvents
        .publishCompleted(orchestratorJobId, step2Result)
        .catch(() => {});
    } catch (err) {
      await this.processMonitor
        .update(processId, {
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        })
        .catch(() => {});
      await this.jobEvents
        .publishFailed(
          orchestratorJobId,
          err instanceof Error ? err.message : String(err),
        )
        .catch(() => {});
      throw err;
    }
  }

  private async runStep(
    parentJobId: string,
    queueName: string,
    payload: StateJobPayload,
    stepLabel: string,
    onChildJobCreated?: (childJobId: string) => Promise<void>,
  ): Promise<any> {
    const childJobId = randomUUID();

    if (onChildJobCreated) {
      await onChildJobCreated(childJobId).catch((e: Error) =>
        this.logger.warn(`onChildJobCreated callback failed: ${e.message}`),
      );
    }

    const enrichedPayload: StateJobPayload = {
      ...payload,
      data: { ...payload.data, __jobId: childJobId },
    };

    return new Promise<any>((resolve, reject) => {
      let replyCt = '';
      let progressCt = '';
      let settled = false;

      const settle = (fn: () => void) => {
        if (!settled) {
          settled = true;
          fn();
        }
      };

      const cleanup = () => {
        if (replyCt)
          this.amqpConnection.managedChannel.cancel(replyCt).catch(() => {});
        if (progressCt)
          this.amqpConnection.managedChannel.cancel(progressCt).catch(() => {});
      };

      void (async () => {
        try {
          const ch = this.amqpConnection.managedChannel;

          const { queue: replyQ } = await ch.assertQueue('', {
            exclusive: true,
            autoDelete: true,
          });
          const { queue: progressQ } = await ch.assertQueue('', {
            exclusive: true,
            autoDelete: true,
          });
          await ch.bindQueue(progressQ, 'job-events', `${childJobId}.progress`);

          const replyResult = await ch.consume(replyQ, (msg) => {
            if (!msg) return;
            ch.ack(msg);
            cleanup();
            try {
              const data = JSON.parse(msg.content.toString());
              settle(() =>
                data.__error ? reject(new Error(data.__error)) : resolve(data),
              );
            } catch (err) {
              settle(() => reject(err));
            }
          });
          replyCt = replyResult.consumerTag;

          const progressResult = await ch.consume(progressQ, (msg) => {
            if (!msg) return;
            ch.ack(msg);
            try {
              const data = JSON.parse(msg.content.toString());
              this.jobEvents
                .publishProgress(parentJobId, { ...data, step: stepLabel })
                .catch(() => {});
            } catch {}
          });
          progressCt = progressResult.consumerTag;

          await this.amqpConnection.publish('', queueName, enrichedPayload, {
            correlationId: childJobId,
            replyTo: replyQ,
            persistent: true,
          });
        } catch (err) {
          settle(() => reject(err));
        }
      })();
    });
  }
}
