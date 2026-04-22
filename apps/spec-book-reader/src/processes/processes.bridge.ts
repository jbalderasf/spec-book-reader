import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QueueEvents } from 'bullmq';
import { ORCHESTRATOR_QUEUE } from 'sbr/core';
import { ProcessMonitorService } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';

@Injectable()
export class ProcessesBridgeService implements OnModuleInit, OnModuleDestroy {
  private queueEvents: QueueEvents;

  constructor(
    private readonly config: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
  ) {}

  onModuleInit(): void {
    const connection = {
      host: this.config.get<string>('REDIS_HOST', 'localhost'),
      port: this.config.get<number>('REDIS_PORT', 6379),
    };

    this.queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });

    this.queueEvents.on('progress', async ({ jobId, data }) => {
      const processId = await this.resolveProcessId(jobId);
      if (!processId) return;

      const { percentage, step } = data as { percentage: number; step: string };
      this.gateway.broadcast('process:progress', { processId, step, percentage });
      this.processMonitor.update(processId, { lastProgress: { step, percentage } }).catch(() => {});
    });

    this.queueEvents.on('completed', async ({ jobId }) => {
      const processId = await this.resolveProcessId(jobId);
      if (!processId) return;
      this.gateway.broadcast('process:status', { processId, status: 'completed' });
    });

    this.queueEvents.on('failed', async ({ jobId }) => {
      const processId = await this.resolveProcessId(jobId);
      if (!processId) return;
      this.gateway.broadcast('process:status', { processId, status: 'failed' });
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queueEvents?.close();
  }

  private async resolveProcessId(orchestratorJobId: string): Promise<string | null> {
    const all = await this.processMonitor.getAll();
    return all.find((p) => p.orchestratorJobId === orchestratorJobId)?.processId ?? null;
  }
}
