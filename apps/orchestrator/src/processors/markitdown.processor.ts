import { Injectable, Logger } from '@nestjs/common';
import {
  RabbitSubscribe,
  AmqpConnection,
  defaultNackErrorHandler,
} from '@golevelup/nestjs-rabbitmq';
import { ConfigService } from '@nestjs/config';

type AmqpMsg = { properties: { correlationId?: string; replyTo?: string } };
import { randomUUID } from 'crypto';
import {
  MARKITDOWN_QUEUE,
  type StateJobPayload,
  JobEventsHelper,
} from 'sbr/core';
import { spawn } from 'child_process';
import * as path from 'path';

type PythonEvent = {
  type: string;
  percentage?: number;
  step?: string;
  message?: string;
  outputFile?: string;
  outputDir?: string;
  imagesDir?: string;
  totalPages?: number;
  jobId?: string;
};

@Injectable()
export class MarkitdownProcessor {
  private readonly logger = new Logger(MarkitdownProcessor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly amqpConnection: AmqpConnection,
    private readonly jobEvents: JobEventsHelper,
  ) {}

  @RabbitSubscribe({
    exchange: '',
    routingKey: MARKITDOWN_QUEUE,
    queue: MARKITDOWN_QUEUE,
    queueOptions: {
      durable: true,
      deadLetterExchange: 'dlx',
      deadLetterRoutingKey: `${MARKITDOWN_QUEUE}-dlq`,
      arguments: { 'x-max-delivery-count': 3 },
    },
    errorHandler: defaultNackErrorHandler,
  })
  async process(payload: StateJobPayload, amqpMsg: AmqpMsg): Promise<void> {
    const jobId = amqpMsg.properties.correlationId ?? randomUUID();
    const replyTo = amqpMsg.properties.replyTo as string | undefined;

    const {
      filePath,
      jobId: dataJobId,
      singleFile,
    } = payload.data as {
      filePath: string;
      jobId?: string;
      singleFile?: boolean;
    };

    const effectiveJobId = dataJobId ?? jobId;

    const scriptPath =
      process.env.MARKITDOWN_WORKER_PATH ??
      path.resolve(process.cwd(), 'workers', 'markitdown-worker', 'main.py');

    const pythonBin =
      process.env.MARKITDOWN_PYTHON ??
      path.resolve(path.dirname(scriptPath), '.venv', 'bin', 'python3.12');

    const outPath = this.configService.get<string>('OUT_PATH', 'out');

    try {
      const result = await new Promise<PythonEvent>((resolve, reject) => {
        const args = [scriptPath, 'convert-pdf-job', filePath];
        if (effectiveJobId) args.push('--id', effectiveJobId);
        if (singleFile) args.push('--single-file');
        args.push('--extract-images');

        const proc = spawn(pythonBin, args, {
          env: { ...process.env, OUT_PATH: outPath },
        });

        let buffer = '';
        let settled = false;

        const settle = (fn: () => void) => {
          if (!settled) {
            settled = true;
            fn();
          }
        };

        proc.stdout.on('data', (chunk: Buffer) => {
          buffer += chunk.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const event = JSON.parse(line) as PythonEvent;

              if (event.type === 'progress') {
                this.jobEvents
                  .publishProgress(jobId, {
                    percentage: event.percentage ?? 0,
                    step: event.step ?? '',
                  })
                  .catch((e: Error) =>
                    this.logger.warn(`publishProgress failed: ${e.message}`),
                  );
              } else if (event.type === 'completed') {
                settle(() => resolve(event));
              } else if (event.type === 'error') {
                settle(() => reject(new Error(event.message)));
              }
            } catch {
              this.logger.warn(`Non-JSON stdout: ${line}`);
            }
          }
        });

        proc.stderr.on('data', (chunk: Buffer) => {
          this.logger.error(`[python] ${chunk.toString().trim()}`);
        });

        proc.on('close', (code) => {
          settle(() => {
            if (code !== 0) {
              reject(new Error(`Python process exited with code ${code}`));
            }
          });
        });

        proc.on('error', (err) => settle(() => reject(err)));
      });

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
