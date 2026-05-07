import { Injectable, Logger, Inject } from '@nestjs/common';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import { EXTRACT_MODEL_PROVIDER, ModelProvider } from 'sbr/core';
import type { AgentTraceCallback } from 'sbr/agent-trace';
import { CheckpointService } from '../checkpoint.service';
import type { ExtractionStateType } from '../extraction.state';
import {
  buildExtractionSystemPrompt,
  buildBatchExtractionUserMessage,
} from '../prompts/extraction.prompt';
import type {
  ExtractionError,
  LLMBatchOutput,
  PartialSpecbookItem,
  SpecbookItem,
} from '../types/extraction.types';

function extractJson(text: string): unknown {
  const match =
    text.match(/```json\s*([\s\S]*?)\s*```/) ??
    text.match(/```\s*([\s\S]*?)\s*```/) ??
    text.match(/(\{[\s\S]*\})/s);
  return JSON.parse(match ? match[1] : text);
}

@Injectable()
export class ExtractPageNode {
  private readonly logger = new Logger(ExtractPageNode.name);

  constructor(
    @Inject(EXTRACT_MODEL_PROVIDER) private readonly modelProvider: ModelProvider,
    private readonly checkpointService: CheckpointService,
  ) {}

  async node(
    state: ExtractionStateType,
    config?: RunnableConfig,
  ): Promise<Partial<ExtractionStateType>> {
    const onProgress = config?.configurable?.onProgress as
      | ((p: number, msg?: string) => void)
      | undefined;
    const traceCallback = config?.configurable?.traceCallback as AgentTraceCallback | undefined;
    const invokeOptions = traceCallback ? { callbacks: [traceCallback], runName: 'extract-page' } : {};

    const batch = state.pendingBatch;

    if (!state.formatDescriptor) {
      this.logger.warn(`[ExtractPageNode] No formatDescriptor, skipping batch of ${batch.length}`);
      return { pagesProcessed: state.pagesProcessed + batch.length };
    }

    if (batch.length === 0) {
      return {};
    }

    const currentPercentage = state.totalPages > 0
      ? Math.round((state.pagesProcessed / state.totalPages) * 100)
      : 0;
    const firstPage = batch[0].pageIndex;
    onProgress?.(currentPercentage, `Procesando página ${firstPage} de ${state.totalPages}...`);

    const systemPrompt = buildExtractionSystemPrompt(state.formatDescriptor);
    const userMessage = buildBatchExtractionUserMessage(
      batch.map((p) => ({ pageNumber: p.pageIndex, pageText: p.cleanText })),
      state.itemEnProgreso,
      state.sourceFile,
    );

    const model = this.modelProvider.getModel({ temperature: 0 });
    let llmOutput: LLMBatchOutput | null = null;
    let parseError: string | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await model.invoke(
          [
            new SystemMessage({
              content: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
            }),
            new HumanMessage(userMessage),
          ],
          invokeOptions,
        );
        const usage = response.response_metadata?.['usage'] as Record<string, number> | undefined;
        if (usage) {
          this.logger.debug(
            `[ExtractPageNode] cache_read=${usage['cache_read_input_tokens'] ?? 0} cache_write=${usage['cache_creation_input_tokens'] ?? 0} input=${usage['input_tokens'] ?? 0}`,
          );
        }
        const content =
          typeof response.content === 'string'
            ? response.content
            : JSON.stringify(response.content);
        llmOutput = extractJson(content) as LLMBatchOutput;
        parseError = null;
        break;
      } catch (e) {
        parseError = (e as Error).message;
        this.logger.warn(
          `[ExtractPageNode] Batch [${batch.map((p) => p.pageIndex).join(',')}] attempt ${attempt + 1} failed: ${parseError}`,
        );
      }
    }

    const newErrors: ExtractionError[] = [];
    const newItems: SpecbookItem[] = [];
    let nextItemEnProgreso: PartialSpecbookItem | null = state.itemEnProgreso;

    if (!llmOutput || parseError) {
      const pageNums = batch.map((p) => p.pageIndex);
      newErrors.push({
        page: pageNums[0],
        message: `Batch [${pageNums.join(',')}]: ${parseError ?? 'Unknown parse error'}`,
      });
    } else {
      newItems.push(...(llmOutput.completedItems ?? []));
      nextItemEnProgreso = llmOutput.itemEnProgreso ?? null;
    }

    const nextProcessed = state.pagesProcessed + batch.length;
    const allItems = [...state.extractedItems, ...newItems];
    const allErrors = [...state.errors, ...newErrors];

    await this.checkpointService.persistPageResult(state.checkpointDir, {
      sourceFile: state.sourceFile,
      totalPages: state.totalPages,
      currentPageIndex: state.currentPageIndex,
      pagesProcessed: nextProcessed,
      skippedPages: state.skippedPages,
      itemEnProgreso: nextItemEnProgreso,
      allItems,
      allErrors,
    });

    const percentage = Math.round((nextProcessed / state.totalPages) * 100);
    const lastPage = batch[batch.length - 1].pageIndex;
    onProgress?.(percentage, `Página ${lastPage} de ${state.totalPages} procesada`);

    this.logger.log(
      `[ExtractPageNode] Batch [${batch.map((p) => p.pageIndex).join(',')}] — items: ${allItems.length}, errors: ${allErrors.length}`,
    );

    return {
      pagesProcessed: nextProcessed,
      itemEnProgreso: nextItemEnProgreso,
      extractedItems: newItems,
      errors: newErrors,
    };
  }
}
