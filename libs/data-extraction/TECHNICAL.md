# data-extraction — Technical Reference

## Overview

LangGraph agent that reads markdown pages (output of PDF parser) and extracts structured FF&E specbook items. Supports checkpoint/resume, two-model pipeline (calibration + extraction), and BullMQ integration.

---

## Directory Structure

```
libs/data-extraction/src/
├── agent/
│   ├── nodes/
│   │   ├── load-pages.node.ts        # Read page_N.md files from disk
│   │   ├── preprocess-page.node.ts   # OCR cleanup
│   │   ├── calibrate-format.node.ts  # LLM: detect document format
│   │   ├── filter-page.node.ts       # Heuristic: skip noise/toc/drawing
│   │   ├── extract-page.node.ts      # LLM: extract FF&E data per page
│   │   └── finalize-items.node.ts    # Flush itemEnProgreso, final checkpoint
│   ├── prompts/
│   │   ├── calibration.prompt.ts
│   │   └── extraction.prompt.ts
│   ├── types/
│   │   └── extraction.types.ts       # All domain types
│   ├── checkpoint.service.ts
│   ├── extraction.state.ts           # LangChain Annotation.Root state
│   └── extraction.graph.ts           # Graph wiring + conditional edges
├── data-extraction.module.ts
├── data-extraction.service.ts        # Entry point: extract()
└── index.ts
```

---

## State (`extraction.state.ts`)

| Field | Type | Reducer | Description |
|-------|------|---------|-------------|
| `jobOutputPath` | `string` | replace | Output root directory |
| `sourceFile` | `string` | replace | Source PDF path |
| `totalPages` | `number` | replace | Total pages loaded |
| `formatDescriptor` | `FormatDescriptor \| null` | replace | LLM-detected format patterns |
| `pages` | `PageContent[]` | replace | All pages with raw + clean text |
| `currentPageIndex` | `number` | replace | Index of page being processed |
| `pageClassification` | `PageClassification` | replace | Current page classification |
| `itemEnProgreso` | `PartialSpecbookItem \| null` | replace | Item accumulating across pages |
| `extractedItems` | `SpecbookItem[]` | **append** | Completed items |
| `skippedPages` | `number[]` | **append** | Filtered page indices |
| `errors` | `ExtractionError[]` | **append** | Per-page errors |
| `pagesProcessed` | `number` | replace | Pages sent to LLM |
| `checkpointDir` | `string` | replace | Checkpoint directory path |
| `isResuming` | `boolean` | replace | Skip calibration when resuming |

---

## Graph Flow (`extraction.graph.ts`)

```
START
  │
  ▼
loadPages ──────────────────────────────────────────
  │
  ▼
preprocessPages
  │
  ├─ isResuming=false ──► calibrateFormat ─┐
  │                                        │
  └─ isResuming=true  ──────────────────── ┤
                                           ▼
                                       filterPage ◄────────────────────┐
                                           │                            │
                          ┌────────────────┼────────────────┐          │
                          │                │                │          │
                    'valid'           'noise'/'toc'     'end'         │
                          │           'drawing'             │          │
                          ▼               │                 │          │
                      extractPage         │         finalizeItems      │
                          │               │                 │          │
                          ├── more pages ─┘─────────────── ┘──► END  │
                          │                                            │
                          └─── more pages ─────────────────────────── ┘
```

### Conditional Edge Functions

| Edge | Condition | Routes to |
|------|-----------|-----------|
| `preprocessPages` → | `isResuming` | `calibrateFormat` / `filterPage` |
| `filterPage` → | `pageClassification` | `extractPage` / `filterPage` / `finalizeItems` |
| `extractPage` → | `currentPageIndex < totalPages` | `filterPage` / `finalizeItems` |

---

## Nodes

### `LoadPagesNode`
- Reads `{jobOutputPath}/pages/page_N.md` files (sorted numerically)
- Extracts image references via `!\[.*?\]\((.*?)\)`
- Sets `pages[]` and `totalPages`

### `PreprocessPageNode`
- Populates `cleanText` for all pages
- Removes: known footer strings, OCR artifacts (`REVIEWDE` → `REVIEWED`), decorative bullets (`· ·`), table cell artifacts (`5<br>3`), stray column separators, excess blank lines
- If `formatDescriptor` set, applies `footerText` pattern too

### `CalibrateFormatNode`
- Runs only on fresh extraction (`isResuming=false`)
- Sends first 5 pages to `CALIBRATE_MODEL_PROVIDER`
- Extracts JSON from response (tries 3 patterns: ` ```json`, ` ``` `, raw object)
- Saves result to `{checkpointDir}/format_descriptor.json`
- On failure: uses empty descriptor (extraction continues degraded)

**Returns `FormatDescriptor`:**
```typescript
{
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
```

### `FilterPageNode`
- No LLM call — pure heuristics
- `noise`: text < 80 chars or image-only
- `toc`: matches TOC pattern
- `drawing`: image + "Page N of M" + < 40 chars
- `valid`: everything else
- Format descriptor patterns applied on top
- Skipped pages added to `skippedPages[]`, index advanced

### `ExtractPageNode`
- Builds system prompt from `formatDescriptor` + full `SpecbookItem` schema
- Builds user message from page text + `itemEnProgreso`
- Calls `EXTRACT_MODEL_PROVIDER` (temp=0), retries once on JSON parse failure
- **Item state machine:**
  - `item_start` + existing `itemEnProgreso` → finalize previous item
  - `completedItems` appended to `extractedItems`
  - New `itemEnProgreso` stored
- Calls `checkpointService.persistPageResult()` after each page
- Calls `onProgress(percentage, message)` callback

**LLM response shape:**
```typescript
{
  pageClassification: 'item_start' | 'item_continuation' | 'noise' | 'toc' | 'drawing';
  completedItems: SpecbookItem[];
  itemEnProgreso: PartialSpecbookItem | null;
}
```

### `FinalizeItemsNode`
- Flushes `itemEnProgreso` as completed item if not null
- Calls `checkpointService.persistFinal()`
- Logs extraction summary

---

## Checkpoint Service (`checkpoint.service.ts`)

### Files Written

| File | Contents |
|------|----------|
| `checkpoint.json` | State snapshot (version, indices, counts, itemEnProgreso) |
| `format_descriptor.json` | Detected FormatDescriptor |
| `items.json` | `SpecbookItem[]` so far |
| `errors.json` | `ExtractionError[]` so far |

All files use atomic write: write to `.tmp` → rename.

### Resume Detection (`DataExtractionService.extract`)
1. Check for `{jobOutputPath}/extraction/checkpoint.json`
2. If exists AND `currentPageIndex < totalPages`:
   - Set `isResuming = true`
   - Load `formatDescriptor`, `items`, `errors` into initial state
   - Set `currentPageIndex` from checkpoint
3. Graph skips `calibrateFormat`, goes directly to `filterPage`

---

## LLM Models

| Role | Injection Token | Default Provider | Default Model |
|------|-----------------|------------------|---------------|
| Calibration | `CALIBRATE_MODEL_PROVIDER` | `openrouter` | `nvidia/nemotron-3-super-120b-a12b:free` |
| Extraction | `EXTRACT_MODEL_PROVIDER` | `ollama` | `llama3.2` |

Configured via env vars: `CALIBRATE_LLM_PROVIDER`, `CALIBRATE_LLM_MODEL`, `EXTRACT_LLM_PROVIDER`, `EXTRACT_LLM_MODEL`.

Both use `temperature: 0`.

---

## SpecbookItem Schema

```typescript
interface SpecbookItem {
  itemId: string | null;
  itemName: string;
  specType: 'fixture'|'fabric'|'casegood'|'lighting'|'drapery'|'seating'|'mirror'|'miscellaneous';
  projectName: string;
  projectNumber: string | null;
  areaName: string | null;
  issueDate: string | null;
  status: 'Issued'|'Revised'|'In Progress'|null;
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
  pages: number[];        // 1-based page numbers this item spans
  sourceFile: string | null;
}
```

---

## Service Entry Point

```typescript
// DataExtractionService
async extract(
  jobOutputPath: string,
  sourceFile: string,
  onProgress: (percentage: number, message?: string) => void,
): Promise<ExtractionResult>

interface ExtractionResult {
  success: boolean;
  items: SpecbookItem[];
  errors: ExtractionError[];
  totalPages: number;
  pagesProcessed: number;
  skippedPages: number;
  formatDescriptor: FormatDescriptor | null;
}
```

Called by `LlmProcessor` in `apps/orchestrator` (BullMQ `LLM_QUEUE`).

---

## Input Directory Layout (from PDF parser)

```
{jobOutputPath}/
└── pages/
    ├── page_1.md
    ├── page_2.md
    └── page_N.md
```

## Output Directory Layout (created by this lib)

```
{jobOutputPath}/
├── extraction/
│   ├── checkpoint.json
│   ├── format_descriptor.json
│   ├── items.json
│   └── errors.json
└── logs/
    └── agent-trace.log
```

---

## Agent Tracing

Graph invoked with `AgentTraceCallbackFactory`. Traces LLM calls in `calibrate-format` and `extract-page` nodes. Output streamed to `{jobOutputPath}/logs/agent-trace.log`.

---

## Queue Context

```
ORCHESTRATOR_QUEUE
  → PDF_TO_MD_QUEUE (Python PDF parser)
  → LLM_QUEUE       (DataExtractionService.extract)
```

`LlmProcessor` receives `{ outputDir, sourceFile }`, calls `extract()`, forwards progress via BullMQ job progress updates.
