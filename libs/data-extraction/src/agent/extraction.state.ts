import { Annotation } from '@langchain/langgraph';
import type {
  ExtractionError,
  FormatDescriptor,
  PageClassification,
  PageContent,
  PartialSpecbookItem,
  SpecbookItem,
} from './types/extraction.types';

export const DEFAULT_BATCH_SIZE = 1;

export const ExtractionState = Annotation.Root({
  jobOutputPath: Annotation<string>({
    reducer: (_, v) => v,
    default: () => '',
  }),
  sourceFile: Annotation<string>({
    reducer: (_, v) => v,
    default: () => '',
  }),
  totalPages: Annotation<number>({
    reducer: (_, v) => v,
    default: () => 0,
  }),
  formatDescriptor: Annotation<FormatDescriptor | null>({
    reducer: (_, v) => v,
    default: () => null,
  }),
  pages: Annotation<PageContent[]>({
    reducer: (_, v) => v,
    default: () => [],
  }),
  currentPageIndex: Annotation<number>({
    reducer: (_, v) => v,
    default: () => 0,
  }),
  pageClassification: Annotation<PageClassification>({
    reducer: (_, v) => v,
    default: () => 'valid' as PageClassification,
  }),
  itemEnProgreso: Annotation<PartialSpecbookItem | null>({
    reducer: (_, v) => v,
    default: () => null,
  }),
  extractedItems: Annotation<SpecbookItem[]>({
    reducer: (saved, v) => [...saved, ...v],
    default: () => [],
  }),
  skippedPages: Annotation<number[]>({
    reducer: (saved, v) => [...saved, ...v],
    default: () => [],
  }),
  errors: Annotation<ExtractionError[]>({
    reducer: (saved, v) => [...saved, ...v],
    default: () => [],
  }),
  pagesProcessed: Annotation<number>({
    reducer: (_, v) => v,
    default: () => 0,
  }),
  checkpointDir: Annotation<string>({
    reducer: (_, v) => v,
    default: () => '',
  }),
  isResuming: Annotation<boolean>({
    reducer: (_, v) => v,
    default: () => false,
  }),
  batchSize: Annotation<number>({
    reducer: (_, v) => v,
    default: () => DEFAULT_BATCH_SIZE,
  }),
  pendingBatch: Annotation<PageContent[]>({
    reducer: (_, v) => v,
    default: () => [],
  }),
  pageRanges: Annotation<Array<[number, number]> | null>({
    reducer: (_, v) => v,
    default: () => null,
  }),
});

export type ExtractionStateType = typeof ExtractionState.State;
