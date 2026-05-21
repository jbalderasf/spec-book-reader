import { Injectable, Logger } from '@nestjs/common';
import {
  RabbitSubscribe,
  AmqpConnection,
  defaultNackErrorHandler,
} from '@golevelup/nestjs-rabbitmq';
import { randomUUID } from 'crypto';

type AmqpMsg = { properties: { correlationId?: string; replyTo?: string } };
import { LLM_QUEUE, type StateJobPayload, JobEventsHelper } from 'sbr/core';
import { DataExtractionService } from 'sbr/data-extraction';

@Injectable()
export class LlmProcessor {
  private readonly logger = new Logger(LlmProcessor.name);

  constructor(
    private readonly dataExtractionService: DataExtractionService,
    private readonly amqpConnection: AmqpConnection,
    private readonly jobEvents: JobEventsHelper,
  ) {}

  @RabbitSubscribe({
    exchange: '',
    routingKey: LLM_QUEUE,
    queue: LLM_QUEUE,
    queueOptions: {
      durable: true,
      deadLetterExchange: 'dlx',
      deadLetterRoutingKey: `${LLM_QUEUE}-dlq`,
      arguments: { 'x-max-delivery-count': 3 },
    },
    errorHandler: defaultNackErrorHandler,
  })
  async process(payload: StateJobPayload, amqpMsg: AmqpMsg): Promise<void> {
    const jobId = amqpMsg.properties.correlationId ?? randomUUID();
    const replyTo = amqpMsg.properties.replyTo as string | undefined;

    const { outputDir, sourceFile, pageRanges } = payload.data as {
      outputDir: string;
      sourceFile?: string;
      pageRanges?: string;
    };

    try {
      const result = await this.dataExtractionService.extract(
        outputDir,
        sourceFile ?? '',
        (percentage, message) => {
          this.jobEvents
            .publishProgress(jobId, {
              percentage,
              step: message ?? 'Extrayendo datos...',
            })
            .catch((e: Error) =>
              this.logger.warn(`publishProgress failed: ${e.message}`),
            );
        },
        pageRanges,
      );

      await this.jobEvents.publishCompleted(jobId, result).catch(() => {});

      if (replyTo) {
        await this.amqpConnection.publish('', replyTo, result);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await this.jobEvents.publishFailed(jobId, reason).catch(() => {});
      if (replyTo) {
        await this.amqpConnection.publish('', replyTo, { __error: reason });
      }
      throw err;
    }
  }
}
