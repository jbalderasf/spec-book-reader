import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { ConfigService } from '@nestjs/config';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE, MARKITDOWN_QUEUE, StateJobPayload } from 'sbr/core';
import { ProcessMonitorService, ProcessState } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';
import { LaunchProcessDto } from './dto/launch-process.dto';

@Injectable()
export class ProcessesService {
  constructor(
    private readonly configService: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
    @InjectQueue(MARKITDOWN_QUEUE) private readonly markitdownQueue: Queue,
  ) {}

  async launchFromFile(
    file: Express.Multer.File,
    opts?: { converterType?: 'pdf-to-md' | 'markitdown'; pageRanges?: string; userId?: string },
  ): Promise<{ processId: string }> {
    return this.launch({ pdfUrl: file.path, ...opts });
  }

  async launch(dto: LaunchProcessDto): Promise<{ processId: string }> {
    const processId = randomUUID();
    const sessionId = randomUUID();

    const effectiveConverter =
      dto.converterType ?? this.configService.get<string>('PDF_CONVERTER_TYPE', 'pdf-to-md');
    const converterFields = effectiveConverter !== 'pdf-to-md' ? { converterType: effectiveConverter } : {};
    const pageRangesField = dto.pageRanges ? { pageRanges: dto.pageRanges } : {};

    const payload: StateJobPayload = {
      sessionId,
      channel: 'web',
      channelId: processId,
      data: { pdfUrl: dto.pdfUrl, overrideJobId: processId, ...converterFields, ...pageRangesField },
    };

    const job = await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);

    await this.processMonitor.save({
      processId,
      orchestratorJobId: job.id!,
      status: 'running',
      currentStep: null,
      currentJobId: null,
      currentQueue: null,
      pdfUrl: dto.pdfUrl,
      sessionId,
      channel: 'web',
      channelId: processId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...(dto.userId ? { userId: dto.userId } : {}),
    });

    this.gateway.broadcast('process:created', { processId });
    return { processId };
  }

  async findAll(userId?: string): Promise<ProcessState[]> {
    const all = await this.processMonitor.getAll();
    if (!userId) return all;
    return all.filter((p) => p.userId === userId);
  }

  async findOne(processId: string): Promise<ProcessState> {
    const state = await this.processMonitor.getById(processId);
    if (!state) throw new NotFoundException(`Proceso "${processId}" no encontrado`);
    return state;
  }

  async pause(processId: string): Promise<ProcessState> {
    const state = await this.findOne(processId);

    if (state.status !== 'running') {
      throw new BadRequestException(
        `No se puede pausar: estado actual es "${state.status}"`,
      );
    }

    if (state.currentJobId && state.currentQueue) {
      await this.cancelBullMqJob(this.resolveQueue(state.currentQueue), state.currentJobId);
    }

    if (state.orchestratorJobId) {
      await this.cancelBullMqJob(this.orchQueue, state.orchestratorJobId);
    }

    return this.processMonitor.update(processId, {
      status: 'paused',
      currentJobId: null,
      currentQueue: null,
    });
  }

  async resume(processId: string): Promise<ProcessState> {
    const state = await this.findOne(processId);

    if (state.status !== 'paused') {
      throw new BadRequestException(
        `No se puede reanudar: estado actual es "${state.status}"`,
      );
    }

    let jobData: Record<string, any>;

    if (state.outputDir) {
      jobData = { resumeJobId: processId };
    } else {
      if (!state.pdfUrl) {
        throw new BadRequestException('No hay pdfUrl guardado para reanudar');
      }
      jobData = { pdfUrl: state.pdfUrl, overrideJobId: processId };
    }

    const payload: StateJobPayload = {
      sessionId: state.sessionId,
      channel: state.channel as 'web' | 'cli',
      channelId: state.channelId,
      data: jobData,
    };

    const job = await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);

    return this.processMonitor.update(processId, {
      status: 'running',
      orchestratorJobId: job.id!,
    });
  }

  async cancel(processId: string): Promise<ProcessState> {
    const state = await this.findOne(processId);

    if (state.status === 'cancelled') {
      return state;
    }

    if (state.currentJobId && state.currentQueue) {
      await this.cancelBullMqJob(this.resolveQueue(state.currentQueue), state.currentJobId);
    }

    if (state.orchestratorJobId) {
      await this.cancelBullMqJob(this.orchQueue, state.orchestratorJobId);
    }

    return this.processMonitor.update(processId, {
      status: 'cancelled',
      currentJobId: null,
      currentQueue: null,
    });
  }

  async getItems(processId: string): Promise<unknown[]> {
    const state = await this.findOne(processId);
    if (!state.outputDir) return [];
    const filePath = join(state.outputDir, 'extraction', 'items.json');
    if (!existsSync(filePath)) return [];
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw) as unknown[];
  }

  async getCheckpoint(processId: string): Promise<unknown | null> {
    const state = await this.findOne(processId);
    if (!state.outputDir) return null;
    const filePath = join(state.outputDir, 'extraction', 'checkpoint.json');
    if (!existsSync(filePath)) return null;
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  }

  async getPdfUrl(processId: string): Promise<string> {
    const state = await this.findOne(processId);
    if (!state.pdfUrl) throw new NotFoundException('Este proceso no tiene PDF asociado');
    return state.pdfUrl;
  }

  private resolveQueue(queueName: string): Queue {
    const map: Record<string, Queue> = {
      [ORCHESTRATOR_QUEUE]: this.orchQueue,
      [PDF_TO_MD_QUEUE]: this.pdfQueue,
      [LLM_QUEUE]: this.llmQueue,
      [MARKITDOWN_QUEUE]: this.markitdownQueue,
    };
    return map[queueName] ?? this.orchQueue;
  }

  private async cancelBullMqJob(queue: Queue, jobId: string): Promise<void> {
    const job = await queue.getJob(jobId);
    if (!job) return;
    try {
      await job.remove();
    } catch {
      await (job as any).remove({ force: true });
    }
  }
}
