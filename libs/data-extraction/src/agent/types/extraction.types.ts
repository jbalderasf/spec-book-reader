export interface ContactInfo {
  name: string | null;
  address: string | null;
  phone: string | null;
  fax: string | null;
  contact: string | null;
  email: string | null;
  web: string | null;
}

export interface FabricSpec {
  patternNumber: string | null;
  patternName: string | null;
  color: string | null;
  width: string | null;
  repeat: string | null;
  content: string | null;
  durability: string | null;
  groundcloth: string | null;
  railroad: string | null;
  fireRating: string | null;
  backing: string | null;
  finish: string | null;
  soilStainTreatment: string | null;
  totalQty: string | null;
  areaQty: string | null;
  bulkQty: string | null;
}

export interface CasegoodSpec {
  finish: string | null;
  edgeDetail: string | null;
  baseMaterialFinish: string | null;
  comColDetails: string | null;
}

export interface ItemReference {
  itemId: string;
  modelNumber: string | null;
  label: string | null;
}

export interface SpecbookItem {
  itemId: string | null;
  itemName: string;
  specType:
    | 'fixture'
    | 'fabric'
    | 'casegood'
    | 'lighting'
    | 'drapery'
    | 'seating'
    | 'mirror'
    | 'miscellaneous';
  projectName: string;
  projectNumber: string | null;
  areaName: string | null;
  issueDate: string | null;
  status: 'Issued' | 'Revised' | 'In Progress' | null;
  statusDate: string | null;
  revisions: string | null;
  preparedBy: string | null;
  designFirm: string | null;
  itemQuantity: string | null;
  itemQuantityLocations: Record<string, number> | null;
  scheduleCategory: string | null;
  manufacturer: ContactInfo | null;
  source: ContactInfo | null;
  modelNumber: string | null;
  modelName: string | null;
  description: string | null;
  dimensions: string | null;
  colorFinish: string | null;
  notes: string | null;
  codes: string | null;
  references: ItemReference[];
  requiredApprovals: string[];
  instructions: string[];
  fabric: FabricSpec | null;
  casegood: CasegoodSpec | null;
  pages: number[];
  sourceFile: string | null;
  // Budget extraction fields
  controlNo: string | null;
  alphaControlNo: string | null;
  uomCode: string | null;
  unitPrice: number | null;
  specPrice: number | null;
  currencyCode: string | null;
  lineItemInstruction: string | null;
  leadTime: string | null;
  freight: boolean;
  taxable: boolean;
  purchaseFee: boolean;
  allowance: boolean;
  commodityHint: string | null;
  confidence: number;
}

export type PartialSpecbookItem = Partial<SpecbookItem> & { pages: number[] };

export interface FormatDescriptor {
  itemStartSignal: string;
  pagesPerItem: number | 'variable';
  continuationSignal: string;
  itemEndSignal: string;
  noisePatterns: string[];
  tocPatterns: string[];
  footerText: string;
  knownFields: string[];
  ocrArtifacts: string[];
  itemIdPattern: string;
  notes: string;
}

export interface PageContent {
  pageIndex: number;
  filePath: string;
  rawText: string;
  cleanText: string;
  imageRefs: string[];
}

export type PageClassification = 'valid' | 'noise' | 'toc' | 'drawing' | 'end';

export interface LLMPageOutput {
  pageClassification: 'item_start' | 'item_continuation' | 'noise' | 'toc' | 'drawing';
  completedItems: SpecbookItem[];
  itemEnProgreso: PartialSpecbookItem | null;
}

export interface LLMBatchOutput {
  completedItems: SpecbookItem[];
  itemEnProgreso: PartialSpecbookItem | null;
}

export interface ExtractionError {
  page: number;
  message: string;
  raw?: string;
}

export interface ExtractionCheckpoint {
  version: 1;
  savedAt: string;
  sourceFile: string;
  totalPages: number;
  currentPageIndex: number;
  pagesProcessed: number;
  skippedPages: number[];
  itemEnProgreso: PartialSpecbookItem | null;
  extractedItemsCount: number;
}

export interface ExtractionResult {
  success: boolean;
  items: SpecbookItem[];
  errors: ExtractionError[];
  totalPages: number;
  pagesProcessed: number;
  skippedPages: number;
  formatDescriptor: FormatDescriptor | null;
}
