import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, renameSync, rmSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { ORCHESTRATOR_QUEUE, BudgetContext, StateJobPayload } from 'sbr/core';
import { ProcessMonitorService, ProcessState, ProcessStatus } from 'sbr/process-monitor';
import type { SpecbookItem } from 'sbr/data-extraction';

export interface FileRecord {
  file_id: string;
  user_id: string;
  original_name: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progress: number;
  item_count: number | null;
  created_at: string;
  completed_at: string | null;
  error_message: string | null;
}

@Injectable()
export class FilesService {
  constructor(
    private readonly config: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly amqpConnection: AmqpConnection,
  ) {}

  async upload(
    file: Express.Multer.File,
    userId: string,
    originalName: string,
    clientId: string,
    budgetContextRaw?: string,
  ): Promise<FileRecord> {
    const fileId = randomUUID();
    const orchJobId = randomUUID();
    const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '');

    const userDir = this.userFilesDir(safeUserId, clientId);
    mkdirSync(userDir, { recursive: true });
    const destPath = resolve(userDir, `${fileId}.pdf`);
    renameSync(file.path, destPath);

    let budgetContext: BudgetContext | undefined;
    if (budgetContextRaw) {
      try {
        budgetContext = JSON.parse(budgetContextRaw) as BudgetContext;
      } catch {}
    }

    const now = new Date().toISOString();
    const state: ProcessState = {
      processId: fileId,
      orchestratorJobId: orchJobId,
      status: 'running',
      currentStep: null,
      currentJobId: null,
      currentQueue: null,
      pdfUrl: destPath,
      sessionId: randomUUID(),
      channel: 'web',
      channelId: fileId,
      createdAt: now,
      updatedAt: now,
      clientId,
      userId: safeUserId,
      originalName: originalName || file.originalname,
      budgetContext,
    };

    await this.processMonitor.save(state);

    const payload: StateJobPayload = {
      sessionId: state.sessionId,
      channel: 'web',
      channelId: fileId,
      clientId,
      data: { pdfUrl: destPath, overrideJobId: fileId },
    };

    await this.amqpConnection.publish('', ORCHESTRATOR_QUEUE, payload, {
      correlationId: orchJobId,
      persistent: true,
    });

    return this.toFileRecord(state);
  }

  async list(userId: string, clientId: string): Promise<FileRecord[]> {
    const all = await this.processMonitor.getAll(clientId);
    return all
      .filter((s) => s.userId === userId)
      .map((s) => this.toFileRecord(s));
  }

  async getStatus(fileId: string, clientId: string): Promise<object> {
    const state = await this.processMonitor.getById(fileId);
    if (!state || state.clientId !== clientId) throw new NotFoundException(`File "${fileId}" not found`);

    return {
      file_id: fileId,
      status: this.mapStatus(state.status),
      progress: state.lastProgress?.percentage ?? 0,
      stage: this.deriveStage(state),
      message: state.lastProgress?.step ?? null,
    };
  }

  async getResult(fileId: string, clientId: string): Promise<object> {
    const state = await this.processMonitor.getById(fileId);
    if (!state || state.clientId !== clientId) throw new NotFoundException(`File "${fileId}" not found`);

    if (state.status !== 'completed') {
      throw new ConflictException({
        error: 'file_not_ready',
        status: this.mapStatus(state.status),
        progress: state.lastProgress?.percentage ?? 0,
      });
    }

    if (!state.outputDir) throw new NotFoundException('Output directory not available');

    const itemsPath = join(state.outputDir, 'extraction', 'items.json');
    if (!existsSync(itemsPath)) throw new NotFoundException('Extraction result not found');

    const items = JSON.parse(readFileSync(itemsPath, 'utf-8')) as SpecbookItem[];

    return {
      file_id: fileId,
      source_file: state.originalName ?? null,
      extracted_at: state.completedAt ?? null,
      page_count: null,
      item_count: items.length,
      items: items.map((item) => this.mapItemToApiFormat(item, state.budgetContext)),
    };
  }

  async delete(fileId: string, userId: string, clientId: string): Promise<void> {
    const state = await this.processMonitor.getById(fileId);
    if (!state || state.clientId !== clientId) throw new NotFoundException(`File "${fileId}" not found`);
    if (state.userId !== userId) throw new ForbiddenException();

    const outBase = resolve(process.cwd(), this.config.get<string>('OUT_PATH', 'out'));
    const outDir = join(outBase, clientId, fileId);
    if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });

    const pdfPath = join(this.userFilesDir(userId, clientId), `${fileId}.pdf`);
    if (existsSync(pdfPath)) rmSync(pdfPath);

    await this.processMonitor.delete(fileId);
  }

  private userFilesDir(userId: string, clientId: string): string {
    const uploadsBase = this.config.get<string>('UPLOADS_PATH', 'uploads');
    return join(uploadsBase, clientId, 'users', userId);
  }

  private toFileRecord(state: ProcessState): FileRecord {
    return {
      file_id: state.processId,
      user_id: state.userId ?? '',
      original_name: state.originalName ?? state.pdfUrl?.split('/').pop() ?? '',
      status: this.mapStatus(state.status),
      progress: state.lastProgress?.percentage ?? 0,
      item_count: state.itemCount ?? null,
      created_at: state.createdAt,
      completed_at: state.completedAt ?? null,
      error_message: state.error ?? null,
    };
  }

  private mapStatus(status: ProcessStatus): 'pending' | 'processing' | 'completed' | 'failed' {
    switch (status) {
      case 'completed':
        return 'completed';
      case 'failed':
      case 'cancelled':
        return 'failed';
      case 'running':
        return 'processing';
      default:
        return 'pending';
    }
  }

  private deriveStage(state: ProcessState): string {
    if (state.status === 'completed') return 'done';
    if (state.status === 'failed' || state.status === 'cancelled') return 'done';
    if (!state.currentStep) return 'queued';
    if (state.currentStep === 'pdf-to-md') return 'reading_pdf';
    if (state.currentStep === 'llm') return 'extracting_items';
    return 'queued';
  }

  private mapItemToApiFormat(item: SpecbookItem, ctx?: BudgetContext): object {
    const defaultCurrency = ctx?.default_currency ?? 'USD';
    const availableUomCodes = ctx?.available_uom_codes ?? [];

    let quantity = parseFloat(item.itemQuantity ?? '') || 1;
    let uomCode = item.uomCode ?? 'EA';
    let unitPrice = item.unitPrice ?? 0;
    let currencyCode = item.currencyCode ?? defaultCurrency;
    let confidence = item.confidence ?? 0.5;

    const rawControl = (item.controlNo ?? '').replace(/[^0-9]/g, '').slice(0, 8);
    const controlNo = rawControl || '0';

    const alphaFromControl = (item.controlNo ?? '').replace(/[0-9]/g, '').slice(0, 5) || null;
    const alphaControlNo = item.alphaControlNo
      ? item.alphaControlNo.slice(0, 5)
      : alphaFromControl;

    if (availableUomCodes.length > 0 && !availableUomCodes.includes(uomCode)) {
      uomCode = 'EA';
      confidence = 0;
    }

    if (!/^[A-Z]{3}$/.test(currencyCode)) {
      currencyCode = defaultCurrency;
    }

    if (quantity < 0) {
      quantity = 1;
      confidence = 0;
    }

    if (unitPrice < 0) {
      unitPrice = 0;
      confidence = 0;
    }

    let leadTime = item.leadTime ?? null;
    if (leadTime !== null) {
      const n = parseInt(leadTime, 10);
      leadTime = isNaN(n) || n < 0 || n > 99 ? '0' : String(n);
    }

    return {
      description: item.description ?? item.itemName,
      reference_no: item.modelNumber ?? null,
      reference_no2: null,
      quantity,
      uom_code: uomCode,
      unit_price: unitPrice,
      spec_price: item.specPrice ?? null,
      currency_code: currencyCode,
      control_no: controlNo,
      alpha_control_no: alphaControlNo,
      line_item_instruction:
        item.lineItemInstruction ??
        (item.instructions?.length ? item.instructions.join('; ') : null),
      freight: item.freight ?? true,
      taxable: item.taxable ?? true,
      purchase_fee: item.purchaseFee ?? true,
      allowance: item.allowance ?? false,
      lead_time: leadTime,
      commodity_hint: item.commodityHint ?? item.specType ?? null,
      page_references: item.pages,
      confidence,
      notes: item.notes ?? null,
    };
  }
}
