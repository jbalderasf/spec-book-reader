import { Injectable, Logger, Inject } from '@nestjs/common';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import { EXTRACT_MODEL_PROVIDER, ModelProvider } from 'sbr/core';
import type { AgentTraceCallback } from 'sbr/agent-trace';
import { CheckpointService } from '../checkpoint.service';
import type { ExtractionStateType } from '../extraction.state';
import {
  buildExtractionSystemPrompt,
  buildExtractionUserMessage,
} from '../prompts/extraction.prompt';
import type {
  ExtractionError,
  LLMPageOutput,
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

    const page = state.pages[state.currentPageIndex];
    const pageNumber = page.pageIndex;

    if (!state.formatDescriptor) {
      this.logger.warn(`[ExtractPageNode] No formatDescriptor at page ${pageNumber}, skipping`);
      return {
        currentPageIndex: state.currentPageIndex + 1,
        pagesProcessed: state.pagesProcessed + 1,
      };
    }

    const systemPrompt = buildExtractionSystemPrompt(state.formatDescriptor);
    const userMessage = buildExtractionUserMessage(
      pageNumber,
      page.cleanText,
      state.itemEnProgreso,
      state.sourceFile,
    );

    const model = this.modelProvider.getModel({ temperature: 0 });
    let llmOutput: LLMPageOutput | null = null;
    let parseError: string | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await model.invoke(
          [new SystemMessage(systemPrompt), new HumanMessage(userMessage)],
          invokeOptions,
        );
        const content =
          typeof response.content === 'string'
            ? response.content
            : JSON.stringify(response.content);
        llmOutput = extractJson(content) as LLMPageOutput;
        parseError = null;
        break;
      } catch (e) {
        parseError = (e as Error).message;
        this.logger.warn(`[ExtractPageNode] Page ${pageNumber} attempt ${attempt + 1} failed: ${parseError}`);
      }
    }

    const newErrors: ExtractionError[] = [];
    const newItems: SpecbookItem[] = [];
    let nextItemEnProgreso: PartialSpecbookItem | null = state.itemEnProgreso;
    const nextIndex = state.currentPageIndex + 1;
    const nextProcessed = state.pagesProcessed + 1;

    if (!llmOutput || parseError) {
      newErrors.push({ page: pageNumber, message: parseError ?? 'Unknown parse error' });
    } else {
      const cls = llmOutput.pageClassification;

      if (cls === 'noise' || cls === 'toc' || cls === 'drawing') {
        // LLM confirms noise — skip
      } else {
        if (cls === 'item_start' && state.itemEnProgreso && state.itemEnProgreso.pages?.length) {
          newItems.push(state.itemEnProgreso as SpecbookItem);
        }

        newItems.push(...(llmOutput.completedItems ?? []));
        nextItemEnProgreso = llmOutput.itemEnProgreso ?? null;
      }
    }

    const allItems = [...state.extractedItems, ...newItems];
    const allErrors = [...state.errors, ...newErrors];

    await this.checkpointService.persistPageResult(state.checkpointDir, {
      sourceFile: state.sourceFile,
      totalPages: state.totalPages,
      currentPageIndex: nextIndex,
      pagesProcessed: nextProcessed,
      skippedPages: state.skippedPages,
      itemEnProgreso: nextItemEnProgreso,
      allItems,
      allErrors,
    });

    const percentage = Math.round((nextProcessed / state.totalPages) * 100);
    onProgress?.(percentage, `Página ${pageNumber} de ${state.totalPages} procesada`);

    this.logger.log(
      `[ExtractPageNode] Page ${pageNumber}/${state.totalPages} — items: ${allItems.length}, errors: ${allErrors.length}`,
    );

    return {
      currentPageIndex: nextIndex,
      pagesProcessed: nextProcessed,
      itemEnProgreso: nextItemEnProgreso,
      extractedItems: newItems,
      errors: newErrors,
    };
  }
}
