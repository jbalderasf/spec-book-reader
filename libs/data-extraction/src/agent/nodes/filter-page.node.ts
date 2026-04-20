import { Injectable } from '@nestjs/common';
import type { ExtractionStateType } from '../extraction.state';
import type { PageClassification } from '../types/extraction.types';

const MIN_TEXT_LENGTH = 80;
const IMAGE_ONLY_PATTERN = /^(\s*!\[.*?\]\(.*?\)\s*)+$/s;
const TOC_PATTERN = /ITEM\s*#.*QUANTITY.*STATUS/is;
const DRAWING_PAGE_PATTERN = /Page\s+\d+\s+of\s+\d+/i;

function heuristicClassify(cleanText: string): PageClassification {
  const textWithoutImages = cleanText.replace(/!\[.*?\]\(.*?\)/g, '').trim();

  if (textWithoutImages.length < MIN_TEXT_LENGTH) return 'noise';
  if (IMAGE_ONLY_PATTERN.test(cleanText)) return 'noise';
  if (TOC_PATTERN.test(textWithoutImages)) return 'toc';

  // Drawing: image + only "Page N of M" line + no other text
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
    if (state.currentPageIndex >= state.totalPages) {
      return { pageClassification: 'end' };
    }

    const page = state.pages[state.currentPageIndex];
    let classification = heuristicClassify(page.cleanText);

    // Apply additional noise patterns from format descriptor
    if (classification === 'valid' && state.formatDescriptor) {
      for (const pattern of state.formatDescriptor.noisePatterns) {
        if (pattern && page.cleanText.toLowerCase().includes(pattern.toLowerCase())) {
          classification = 'noise';
          break;
        }
      }
      for (const pattern of state.formatDescriptor.tocPatterns) {
        if (pattern && page.cleanText.toLowerCase().includes(pattern.toLowerCase())) {
          classification = 'toc';
          break;
        }
      }
    }

    if (classification !== 'valid') {
      const nextIndex = state.currentPageIndex + 1;
      return {
        pageClassification: nextIndex >= state.totalPages ? 'end' : classification,
        currentPageIndex: nextIndex,
        skippedPages: [page.pageIndex],
      };
    }

    return { pageClassification: 'valid' };
  }
}
