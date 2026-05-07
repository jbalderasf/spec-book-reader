import { Injectable, Logger } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import type { ExtractionStateType } from '../extraction.state';
import type { PageContent } from '../types/extraction.types';

@Injectable()
export class LoadPagesNode {
  private readonly logger = new Logger(LoadPagesNode.name);

  async node(state: ExtractionStateType): Promise<Partial<ExtractionStateType>> {
    const dir = path.join(state.jobOutputPath, 'pages');
    let entries: string[];

    try {
      entries = await fs.readdir(dir);
    } catch (e) {
      throw new Error(`[LoadPagesNode] Cannot read directory "${dir}": ${(e as Error).message}`);
    }

    const pageFiles = entries
      .filter((f) => /^page_\d+\.md$/i.test(f))
      .sort((a, b) => {
        const na = parseInt(a.match(/\d+/)?.[0] ?? '0', 10);
        const nb = parseInt(b.match(/\d+/)?.[0] ?? '0', 10);
        return na - nb;
      });

    if (pageFiles.length === 0) {
      throw new Error(`[LoadPagesNode] No page_N.md files found in "${dir}"`);
    }

    const pages: PageContent[] = [];

    for (const fileName of pageFiles) {
      const filePath = path.join(dir, fileName);
      const pageIndex = parseInt(fileName.match(/\d+/)?.[0] ?? '0', 10);

      try {
        const rawText = await fs.readFile(filePath, 'utf-8');
        const imageRefs = [...rawText.matchAll(/!\[.*?\]\((.*?)\)/g)].map((m) => m[1]);
        pages.push({ pageIndex, filePath, rawText, cleanText: '', imageRefs });
      } catch (e) {
        this.logger.warn(`[LoadPagesNode] Could not read "${fileName}": ${(e as Error).message}`);
      }
    }

    const ranges = state.pageRanges;
    const filteredPages = ranges
      ? pages.filter(({ pageIndex }) =>
          ranges.some(([start, end]) => pageIndex >= start && pageIndex <= end),
        )
      : pages;

    if (ranges) {
      this.logger.log(
        `[LoadPagesNode] Page ranges filter: ${ranges.map(([s, e]) => `${s}-${e}`).join(', ')} — ${filteredPages.length}/${pages.length} pages selected`,
      );
    } else {
      this.logger.log(`[LoadPagesNode] Loaded ${pages.length} pages from "${dir}"`);
    }

    return {
      pages: filteredPages,
      totalPages: filteredPages.length,
    };
  }
}
