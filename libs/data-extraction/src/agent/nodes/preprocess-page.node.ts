import { Injectable } from '@nestjs/common';
import type { ExtractionStateType } from '../extraction.state';
import type { PageContent } from '../types/extraction.types';

const KNOWN_FOOTERS = [
  /MARZIPAN\s+\d+\s+PALM BEACH LAKES BLVD[^\n]*/gi,
  /\d+\s+BROADWAY[^\n]*CHAMPALIMAUD\.DESIGN[^\n]*/gi,
  /115 BROADWAY[^\n]*CHAMPALIMAUD\.DESIGN[^\n]*/gi,
];

function cleanText(raw: string, footerText?: string): string {
  let text = raw;

  // Strip known footer lines
  for (const pattern of KNOWN_FOOTERS) {
    text = text.replace(pattern, '');
  }

  // Strip format-specific footer discovered during calibration
  if (footerText && footerText.trim().length > 10) {
    const escaped = footerText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(escaped, 'g'), '');
  }

  // Fix systematic OCR error in Champalimaud specbooks
  text = text.replace(/\bREVIEWDE\b/g, 'REVIEWED');

  // Strip decorative bullet artifacts from Wimberly specbooks
  text = text.replace(/·\s*·/g, '');

  // Normalize digit<br>digit OCR artifacts in table cells (e.g. 5<br>3)
  text = text.replace(/\b(\d+)<br>(\d+)\b/gi, '');

  // Strip standalone stray column-separator numbers in Marzipan (51, 52, 53)
  // Only when they appear isolated between text fields (surrounded by spaces/newlines)
  text = text.replace(/(^|\s)(5[123])(\s|$)/gm, '$1$3');

  // Collapse multiple blank lines
  text = text.replace(/\n{3,}/g, '\n\n').trim();

  return text;
}

@Injectable()
export class PreprocessPageNode {
  node(state: ExtractionStateType): Partial<ExtractionStateType> {
    const footerText = state.formatDescriptor?.footerText ?? '';

    const pages: PageContent[] = state.pages.map((page) => ({
      ...page,
      cleanText: cleanText(page.rawText, footerText),
    }));

    return { pages };
  }
}
