import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { ConfigService } from '@nestjs/config';
import { ORCHESTRATOR_QUEUE, StateJobPayload } from 'sbr/core';
import { ProcessMonitorService, ProcessState } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';
import { LaunchProcessDto } from './dto/launch-process.dto';

@Injectable()
export class ProcessesService {
  constructor(
    private readonly configService: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
    private readonly amqpConnection: AmqpConnection,
  ) {}

  async launchFromFile(
    file: Express.Multer.File,
    opts: { converterType?: 'pdf-to-md' | 'markitdown'; pageRanges?: string; userId?: string },
    clientId: string,
  ): Promise<{ processId: string }> {
    return this.launch({ pdfUrl: file.path, ...opts }, clientId);
  }

  async launch(dto: LaunchProcessDto, clientId: string): Promise<{ processId: string }> {
    const processId = randomUUID();
    const sessionId = randomUUID();
    const orchJobId = randomUUID();

    const effectiveConverter =
      dto.converterType ?? this.configService.get<string>('PDF_CONVERTER_TYPE', 'pdf-to-md');
    const converterFields = effectiveConverter !== 'pdf-to-md' ? { converterType: effectiveConverter } : {};
    const pageRangesField = dto.pageRanges ? { pageRanges: dto.pageRanges } : {};

    const payload: StateJobPayload = {
      sessionId,
      channel: 'web',
      channelId: processId,
      clientId,
      data: { pdfUrl: dto.pdfUrl, overrideJobId: processId, ...converterFields, ...pageRangesField },
    };

    await this.processMonitor.save({
      processId,
      orchestratorJobId: orchJobId,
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
      clientId,
      ...(dto.userId ? { userId: dto.userId } : {}),
    });

    await this.amqpConnection.publish('', ORCHESTRATOR_QUEUE, payload, {
      correlationId: orchJobId,
      persistent: true,
    });

    this.gateway.broadcast('process:created', { processId });
    return { processId };
  }

  async findAll(clientId: string, userId?: string): Promise<ProcessState[]> {
    const all = await this.processMonitor.getAll(clientId);
    if (!userId) return all;
    return all.filter((p) => p.userId === userId);
  }

  async findOne(processId: string, clientId: string): Promise<ProcessState> {
    const state = await this.processMonitor.getById(processId);
    if (!state || state.clientId !== clientId) {
      throw new NotFoundException(`Proceso "${processId}" no encontrado`);
    }
    return state;
  }

  async pause(processId: string, clientId: string): Promise<ProcessState> {
    const state = await this.findOne(processId, clientId);

    if (state.status !== 'running') {
      throw new BadRequestException(
        `No se puede pausar: estado actual es "${state.status}"`,
      );
    }

    return this.processMonitor.update(processId, {
      status: 'paused',
      currentJobId: null,
      currentQueue: null,
    });
  }

  async resume(processId: string, clientId: string): Promise<ProcessState> {
    const state = await this.findOne(processId, clientId);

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

    const orchJobId = randomUUID();
    const payload: StateJobPayload = {
      sessionId: state.sessionId,
      channel: state.channel as 'web' | 'cli',
      channelId: state.channelId,
      data: jobData,
    };

    await this.amqpConnection.publish('', ORCHESTRATOR_QUEUE, { ...payload, clientId }, {
      correlationId: orchJobId,
      persistent: true,
    });

    return this.processMonitor.update(processId, {
      status: 'running',
      orchestratorJobId: orchJobId,
    });
  }

  async cancel(processId: string, clientId: string): Promise<ProcessState> {
    const state = await this.findOne(processId, clientId);

    if (state.status === 'cancelled') {
      return state;
    }

    return this.processMonitor.update(processId, {
      status: 'cancelled',
      currentJobId: null,
      currentQueue: null,
    });
  }

  async getItems(processId: string, clientId: string): Promise<unknown[]> {
    const state = await this.findOne(processId, clientId);
    if (!state.outputDir) return [];
    const filePath = join(state.outputDir, 'extraction', 'items.json');
    if (!existsSync(filePath)) return [];
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw) as unknown[];
  }

  async getCheckpoint(processId: string, clientId: string): Promise<unknown | null> {
    const state = await this.findOne(processId, clientId);
    if (!state.outputDir) return null;
    const filePath = join(state.outputDir, 'extraction', 'checkpoint.json');
    if (!existsSync(filePath)) return null;
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  }

  async getPdfUrl(processId: string, clientId: string): Promise<string> {
    const state = await this.findOne(processId, clientId);
    if (!state.pdfUrl) throw new NotFoundException('Este proceso no tiene PDF asociado');
    return state.pdfUrl;
  }
}
