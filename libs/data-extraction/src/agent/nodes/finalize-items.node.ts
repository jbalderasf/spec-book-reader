import { Injectable, Logger } from '@nestjs/common';
import { CheckpointService } from '../checkpoint.service';
import type { ExtractionStateType } from '../extraction.state';
import type { SpecbookItem } from '../types/extraction.types';

@Injectable()
export class FinalizeItemsNode {
  private readonly logger = new Logger(FinalizeItemsNode.name);

  constructor(private readonly checkpointService: CheckpointService) {}

  async node(state: ExtractionStateType): Promise<Partial<ExtractionStateType>> {
    const newItems: SpecbookItem[] = [];

    if (state.itemEnProgreso && state.itemEnProgreso.pages?.length) {
      this.logger.log(`[FinalizeItemsNode] Flushing last item in progress`);
      newItems.push(state.itemEnProgreso as SpecbookItem);
    }

    const allItems = [...state.extractedItems, ...newItems];

    await this.checkpointService.persistPageResult(state.checkpointDir, {
      sourceFile: state.sourceFile,
      totalPages: state.totalPages,
      currentPageIndex: state.totalPages,
      pagesProcessed: state.pagesProcessed,
      skippedPages: state.skippedPages,
      itemEnProgreso: null,
      allItems,
      allErrors: state.errors,
    });

    this.logger.log(
      `[FinalizeItemsNode] Extraction complete — ${allItems.length} items, ${state.errors.length} errors, ${state.skippedPages.length} skipped`,
    );

    return {
      extractedItems: newItems,
      itemEnProgreso: null,
    };
  }
}
