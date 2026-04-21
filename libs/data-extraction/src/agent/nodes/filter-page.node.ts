import { Injectable } from '@nestjs/common';
import type { ExtractionStateType } from '../extraction.state';
import type { PageClassification, PageContent } from '../types/extraction.types';

const MIN_TEXT_LENGTH = 80;
const IMAGE_ONLY_PATTERN = /^(\s*!\[.*?\]\(.*?\)\s*)+$/s;
const TOC_PATTERN = /ITEM\s*#.*QUANTITY.*STATUS/is;
const DRAWING_PAGE_PATTERN = /Page\s+\d+\s+of\s+\d+/i;

function heuristicClassify(cleanText: string): PageClassification {
  const textWithoutImages = cleanText.replace(/!\[.*?\]\(.*?\)/g, '').trim();

  if (textWithoutImages.length < MIN_TEXT_LENGTH) return 'noise';
  if (IMAGE_ONLY_PATTERN.test(cleanText)) return 'noise';
  if (TOC_PATTERN.test(textWithoutImages)) return 'toc';

  if (
    cleanText.includes('![') &&
    DRAWING_PAGE_PATTERN.test(textWithoutImages) &&
    textWithoutImages.replace(DRAWING_PAGE_PATTERN, '').trim().length < 40
  ) {
    return 'drawing';
  }

  return 'valid';
}

@Injectable()
export class FilterPageNode {
  node(state: ExtractionStateType): Partial<ExtractionStateType> {
    const { batchSize, formatDescriptor, pages, totalPages } = state;
    let idx = state.currentPageIndex;
    const batch: PageContent[] = [];
    const skipped: number[] = [];

    while (idx < totalPages && batch.length < batchSize) {
      const page = pages[idx];
      let classification = heuristicClassify(page.cleanText);

      if (classification === 'valid' && formatDescriptor) {
        for (const pattern of formatDescriptor.noisePatterns) {
          if (pattern && page.cleanText.toLowerCase().includes(pattern.toLowerCase())) {
            classification = 'noise';
            break;
          }
        }
        if (classification === 'valid') {
          for (const pattern of formatDescriptor.tocPatterns) {
            if (pattern && page.cleanText.toLowerCase().includes(pattern.toLowerCase())) {
              classification = 'toc';
              break;
            }
          }
        }
      }

      if (classification === 'valid') {
        batch.push(page);
      } else {
        skipped.push(page.pageIndex);
      }

      idx++;
    }

    if (batch.length === 0) {
      return {
        pageClassification: 'end',
        currentPageIndex: idx,
        skippedPages: skipped,
      };
    }

    return {
      pageClassification: 'valid',
      pendingBatch: batch,
      currentPageIndex: idx,
      skippedPages: skipped,
    };
  }
}
