import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QueueEvents } from 'bullmq';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { ORCHESTRATOR_QUEUE } from 'sbr/core';
import { ProcessMonitorService, ProcessState } from 'sbr/process-monitor';
import { FilesGateway } from './files.gateway';

@Injectable()
export class FilesBridgeService implements OnModuleInit, OnModuleDestroy {
  private queueEvents: QueueEvents;

  constructor(
    private readonly config: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: FilesGateway,
  ) {}

  onModuleInit(): void {
    const connection = {
      host: this.config.get<string>('REDIS_HOST', 'localhost'),
      port: this.config.get<number>('REDIS_PORT', 6379),
    };
    this.queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });

    this.queueEvents.on('progress', async ({ jobId, data }) => {
      const state = await this.resolveState(jobId);
      if (!state?.userId) return;
      const { percentage, step } = data as { percentage: number; step: string };
      const stage = this.deriveStage(state);
      this.gateway.emitProgress(state.processId, percentage, stage, step);
    });

    this.queueEvents.on('completed', async ({ jobId }) => {
      const state = await this.resolveState(jobId);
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
    });

    this.queueEvents.on('failed', async ({ jobId, failedReason }) => {
      const state = await this.resolveState(jobId);
      if (!state?.userId) return;
      this.gateway.emitError(
        state.processId,
        'extraction_timeout',
        failedReason ?? 'Unknown error',
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queueEvents?.close();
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
