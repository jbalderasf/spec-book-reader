import { Injectable, Logger } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import type {
  ExtractionCheckpoint,
  ExtractionError,
  FormatDescriptor,
  PartialSpecbookItem,
  SpecbookItem,
} from './types/extraction.types';

@Injectable()
export class CheckpointService {
  private readonly logger = new Logger(CheckpointService.name);

  async ensureDir(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  private async atomicWrite(filePath: string, content: string): Promise<void> {
    const tmp = `${filePath}.tmp`;
    await fs.writeFile(tmp, content, 'utf-8');
    await fs.rename(tmp, filePath);
  }

  async loadCheckpoint(checkpointDir: string): Promise<ExtractionCheckpoint | null> {
    const p = path.join(checkpointDir, 'checkpoint.json');
    try {
      const raw = await fs.readFile(p, 'utf-8');
      return JSON.parse(raw) as ExtractionCheckpoint;
    } catch {
      return null;
    }
  }

  async saveCheckpoint(
    checkpointDir: string,
    data: {
      sourceFile: string;
      totalPages: number;
      currentPageIndex: number;
      pagesProcessed: number;
      skippedPages: number[];
      itemEnProgreso: PartialSpecbookItem | null;
      extractedItemsCount: number;
    },
  ): Promise<void> {
    const checkpoint: ExtractionCheckpoint = {
      version: 1,
      savedAt: new Date().toISOString(),
      ...data,
    };
    await this.atomicWrite(
      path.join(checkpointDir, 'checkpoint.json'),
      JSON.stringify(checkpoint, null, 2),
    );
  }

  async loadFormatDescriptor(checkpointDir: string): Promise<FormatDescriptor | null> {
    const p = path.join(checkpointDir, 'format_descriptor.json');
    try {
      const raw = await fs.readFile(p, 'utf-8');
      return JSON.parse(raw) as FormatDescriptor;
    } catch {
      return null;
    }
  }

  async saveFormatDescriptor(checkpointDir: string, descriptor: FormatDescriptor): Promise<void> {
    await this.atomicWrite(
      path.join(checkpointDir, 'format_descriptor.json'),
      JSON.stringify(descriptor, null, 2),
    );
  }

  async loadItems(checkpointDir: string): Promise<SpecbookItem[]> {
    const p = path.join(checkpointDir, 'items.json');
    try {
      const raw = await fs.readFile(p, 'utf-8');
      return JSON.parse(raw) as SpecbookItem[];
    } catch {
      return [];
    }
  }

  async saveItems(checkpointDir: string, items: SpecbookItem[]): Promise<void> {
    await this.atomicWrite(
      path.join(checkpointDir, 'items.json'),
      JSON.stringify(items, null, 2),
    );
  }

  async loadErrors(checkpointDir: string): Promise<ExtractionError[]> {
    const p = path.join(checkpointDir, 'errors.json');
    try {
      const raw = await fs.readFile(p, 'utf-8');
      return JSON.parse(raw) as ExtractionError[];
    } catch {
      return [];
    }
  }

  async saveErrors(checkpointDir: string, errors: ExtractionError[]): Promise<void> {
    await this.atomicWrite(
      path.join(checkpointDir, 'errors.json'),
      JSON.stringify(errors, null, 2),
    );
  }

  async persistPageResult(
    checkpointDir: string,
    opts: {
      sourceFile: string;
      totalPages: number;
      currentPageIndex: number;
      pagesProcessed: number;
      skippedPages: number[];
      itemEnProgreso: PartialSpecbookItem | null;
      allItems: SpecbookItem[];
      allErrors: ExtractionError[];
    },
  ): Promise<void> {
    try {
      await Promise.all([
        this.saveCheckpoint(checkpointDir, {
          sourceFile: opts.sourceFile,
          totalPages: opts.totalPages,
          currentPageIndex: opts.currentPageIndex,
          pagesProcessed: opts.pagesProcessed,
          skippedPages: opts.skippedPages,
          itemEnProgreso: opts.itemEnProgreso,
          extractedItemsCount: opts.allItems.length,
        }),
        this.saveItems(checkpointDir, opts.allItems),
        this.saveErrors(checkpointDir, opts.allErrors),
      ]);
    } catch (e) {
      this.logger.warn(`[CheckpointService] Persist failed: ${(e as Error).message}`);
    }
  }
}
