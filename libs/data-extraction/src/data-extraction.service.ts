import { Injectable, Logger } from '@nestjs/common';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { AgentTraceCallbackFactory } from 'sbr/agent-trace';
import { CheckpointService } from './agent/checkpoint.service';
import { ExtractionGraph } from './agent/extraction.graph';
import { DEFAULT_BATCH_SIZE, type ExtractionStateType } from './agent/extraction.state';
import type { ExtractionResult, SpecbookItem } from './agent/types/extraction.types';

function parsePageRanges(raw: string): Array<[number, number]> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ranges = trimmed.split(',').map((part) => {
    const [a, b] = part.trim().split('-').map(Number);
    return [a, b !== undefined && !isNaN(b) ? b : a] as [number, number];
  });
  return ranges.length > 0 ? ranges : null;
}

@Injectable()
export class DataExtractionService {
  private readonly logger = new Logger(DataExtractionService.name);

  constructor(
    private readonly graph: ExtractionGraph,
    private readonly checkpointService: CheckpointService,
    private readonly traceFactory: AgentTraceCallbackFactory,
    private readonly configService: ConfigService,
  ) {}

  async extract(
    jobOutputPath: string,
    sourceFile: string,
    onProgress: (percentage: number, message?: string) => void,
    pageRangesOverride?: string,
  ): Promise<ExtractionResult> {
    const checkpointDir = path.join(jobOutputPath, 'extraction');
    const logsDir = path.join(jobOutputPath, 'logs');
    await Promise.all([
      this.checkpointService.ensureDir(checkpointDir),
      this.checkpointService.ensureDir(logsDir),
    ]);

    const batchSize = Math.max(1, this.configService.get<number>('EXTRACT_BATCH_SIZE', DEFAULT_BATCH_SIZE));
    this.logger.log(`[DataExtractionService] Batch size: ${batchSize}`);

    const rawRanges = pageRangesOverride ?? this.configService.get<string>('EXTRACT_PAGE_RANGES', '');
    const pageRanges = parsePageRanges(rawRanges);
    if (pageRanges) {
      const source = pageRangesOverride ? 'param' : 'env';
      this.logger.log(`[DataExtractionService] Page ranges (${source}): ${pageRanges.map(([s, e]) => `${s}-${e}`).join(', ')}`);
    }

    let initialState: Partial<ExtractionStateType>;
    let isResuming = false;

    const checkpoint = await this.checkpointService.loadCheckpoint(checkpointDir);

    if (checkpoint && checkpoint.currentPageIndex < checkpoint.totalPages) {
      this.logger.log(
        `[DataExtractionService] Resuming from page ${checkpoint.currentPageIndex}/${checkpoint.totalPages}`,
      );
      isResuming = true;

      const [formatDescriptor, existingItems, existingErrors] = await Promise.all([
        this.checkpointService.loadFormatDescriptor(checkpointDir),
        this.checkpointService.loadItems(checkpointDir),
        this.checkpointService.loadErrors(checkpointDir),
      ]);

      initialState = {
        jobOutputPath,
        sourceFile: checkpoint.sourceFile || sourceFile,
        isResuming: true,
        formatDescriptor,
        currentPageIndex: checkpoint.currentPageIndex,
        pagesProcessed: checkpoint.pagesProcessed,
        itemEnProgreso: checkpoint.itemEnProgreso,
        extractedItems: existingItems,
        errors: existingErrors,
        skippedPages: checkpoint.skippedPages,
        checkpointDir,
        batchSize,
        pageRanges,
      };
    } else {
      this.logger.log(`[DataExtractionService] Fresh extraction from "${jobOutputPath}"`);
      initialState = {
        jobOutputPath,
        sourceFile,
        isResuming: false,
        checkpointDir,
        batchSize,
        pageRanges,
      };
    }

    onProgress(0, isResuming ? 'Reanudando extracción...' : 'Iniciando extracción...');

    const { run, callback } = await this.traceFactory.openRun({
      agentId: 'data-extraction',
      threadId: path.basename(jobOutputPath),
      logPath: path.join(logsDir, 'agent-trace.log'),
    });

    let finalState: ExtractionStateType;
    try {
      finalState = await this.graph.invoke(initialState, {
        configurable: { onProgress, traceCallback: callback },
        recursionLimit: 2000,
      });
    } catch (e) {
      this.logger.error(`[DataExtractionService] Graph error: ${(e as Error).message}`);
      throw e;
    } finally {
      await this.traceFactory.closeRun(run.id);
    }

    onProgress(100, 'Extracción completada');

    const allItems: SpecbookItem[] = finalState.extractedItems;

    return {
      success: true,
      items: allItems,
      errors: finalState.errors,
      totalPages: finalState.totalPages,
      pagesProcessed: finalState.pagesProcessed,
      skippedPages: finalState.skippedPages.length,
      formatDescriptor: finalState.formatDescriptor,
    };
  }
}
