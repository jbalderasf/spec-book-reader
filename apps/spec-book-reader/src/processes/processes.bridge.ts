import { Injectable } from '@nestjs/common';
import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { ProcessMonitorService } from 'sbr/process-monitor';

type AmqpMsg = { fields: { routingKey: string } };
import { ProcessesGateway } from './processes.gateway';

@Injectable()
export class ProcessesBridgeService {
  constructor(
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
  ) {}

  @RabbitSubscribe({
    exchange: 'job-events',
    routingKey: '*.progress',
    queue: 'sbr-progress-bridge',
    queueOptions: { durable: true },
  })
  async handleProgress(
    data: { percentage: number; step: string },
    amqpMsg: AmqpMsg,
  ): Promise<void> {
    const orchJobId = amqpMsg.fields.routingKey.split('.')[0];
    const processId = await this.resolveProcessId(orchJobId);
    if (!processId) return;

    const { percentage, step } = data;
    this.gateway.broadcast('process:progress', { processId, step, percentage });
    this.processMonitor.update(processId, { lastProgress: { step, percentage } }).catch(() => {});
  }

  @RabbitSubscribe({
    exchange: 'job-events',
    routingKey: '*.completed',
    queue: 'sbr-completed-bridge',
    queueOptions: { durable: true },
  })
  async handleCompleted(_: unknown, amqpMsg: AmqpMsg): Promise<void> {
    const orchJobId = amqpMsg.fields.routingKey.split('.')[0];
    const processId = await this.resolveProcessId(orchJobId);
    if (!processId) return;
    this.gateway.broadcast('process:status', { processId, status: 'completed' });
  }

  @RabbitSubscribe({
    exchange: 'job-events',
    routingKey: '*.failed',
    queue: 'sbr-failed-bridge',
    queueOptions: { durable: true },
  })
  async handleFailed(_: unknown, amqpMsg: AmqpMsg): Promise<void> {
    const orchJobId = amqpMsg.fields.routingKey.split('.')[0];
    const processId = await this.resolveProcessId(orchJobId);
    if (!processId) return;
    this.gateway.broadcast('process:status', { processId, status: 'failed' });
  }

  private async resolveProcessId(orchestratorJobId: string): Promise<string | null> {
    const all = await this.processMonitor.getAll();
    return all.find((p) => p.orchestratorJobId === orchestratorJobId)?.processId ?? null;
  }
}
