import { Injectable } from '@nestjs/common';
import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { ConfigService } from '@nestjs/config';

type AmqpMsg = { fields: { routingKey: string } };
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { ProcessMonitorService, ProcessState } from 'sbr/process-monitor';
import { FilesGateway } from './files.gateway';

@Injectable()
export class FilesBridgeService {
  constructor(
    private readonly config: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: FilesGateway,
  ) {}

  @RabbitSubscribe({
    exchange: 'job-events',
    routingKey: '*.progress',
    queue: 'sbr-files-progress-bridge',
    queueOptions: { durable: true },
  })
  async handleProgress(
    data: { percentage: number; step: string },
    amqpMsg: AmqpMsg,
  ): Promise<void> {
    const orchJobId = amqpMsg.fields.routingKey.split('.')[0];
    const state = await this.resolveState(orchJobId);
    if (!state?.userId) return;
    const { percentage, step } = data;
    const stage = this.deriveStage(state);
    this.gateway.emitProgress(state.processId, percentage, stage, step);
  }

  @RabbitSubscribe({
    exchange: 'job-events',
    routingKey: '*.completed',
    queue: 'sbr-files-completed-bridge',
    queueOptions: { durable: true },
  })
  async handleCompleted(_: unknown, amqpMsg: AmqpMsg): Promise<void> {
    const orchJobId = amqpMsg.fields.routingKey.split('.')[0];
    const state = await this.resolveState(orchJobId);
    if (!state?.userId) return;

    const outPath = this.config.get<string>('OUT_PATH', 'out');
    const itemsPath = join(process.cwd(), outPath, state.processId, 'extraction', 'items.json');

    let itemCount = 0;
    if (existsSync(itemsPath)) {
      try {
        itemCount = (JSON.parse(readFileSync(itemsPath, 'utf-8')) as unknown[]).length;
      } catch {}
    }

    const completedAt = new Date().toISOString();
    await this.processMonitor
      .update(state.processId, { itemCount, completedAt })
      .catch(() => {});
    this.gateway.emitCompleted(state.processId, itemCount, completedAt);
  }

  @RabbitSubscribe({
    exchange: 'job-events',
    routingKey: '*.failed',
    queue: 'sbr-files-failed-bridge',
    queueOptions: { durable: true },
  })
  async handleFailed(
    data: { reason?: string },
    amqpMsg: AmqpMsg,
  ): Promise<void> {
    const orchJobId = amqpMsg.fields.routingKey.split('.')[0];
    const state = await this.resolveState(orchJobId);
    if (!state?.userId) return;
    this.gateway.emitError(
      state.processId,
      'extraction_timeout',
      data?.reason ?? 'Unknown error',
    );
  }

  private async resolveState(orchestratorJobId: string): Promise<ProcessState | null> {
    const all = await this.processMonitor.getAll();
    return all.find((p) => p.orchestratorJobId === orchestratorJobId) ?? null;
  }

  private deriveStage(state: ProcessState): string {
    if (state.currentStep === 'pdf-to-md') return 'reading_pdf';
    if (state.currentStep === 'llm') return 'extracting_items';
    return 'queued';
  }
}
