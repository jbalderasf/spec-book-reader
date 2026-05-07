# Agente de Extracción FF&E — Referencia Técnica

El agente lee las páginas markdown generadas por el parser de PDF y extrae cada item FF&E como un objeto estructurado. Usa LangGraph y un pipeline de dos modelos LLM.

---

## Cómo Funciona

### Paso 1 — Cargar páginas
Lee todos los archivos `pages/page_N.md` del directorio de salida del job.

### Paso 2 — Limpiar texto
Cada página pasa por limpieza determinista antes de llegar al LLM:

| Transformación | Razón |
|---|---|
| Strip del footer de firma | Se repite en cada página, no es dato del item |
| `REVIEWDE` → `REVIEWED` | Error sistemático de OCR en specbooks Champalimaud |
| Eliminar `· ·` sueltos | Artefactos decorativos de OCR (Splits FFE) |
| Normalizar `5<br>3` en celdas MD | Números de página del PDF filtrados en celdas de tabla |
| Strip de números sueltos `51`, `52`, `53` | Separadores de columna del PDF (A Spec Book) |

### Paso 3 — Calibrar formato *(solo una vez por documento)*
El agente envía las primeras 5 páginas a un LLM potente para detectar la estructura del documento. Produce un `FormatDescriptor` JSON que guía toda la extracción. Se guarda en disco para no repetirlo si el proceso se interrumpe.

### Paso 4 — Filtrar páginas (sin LLM)
Antes de llamar al LLM costoso, descarta páginas automáticamente:

| Condición | Tipo | Acción |
|---|---|---|
| Texto < 80 chars o solo imágenes | `noise` | Skip |
| Tabla con `ITEM #` + `QUANTITY` + `STATUS` | `toc` | Skip |
| Imagen + `Page N of M` + < 40 chars | `drawing` | Skip |
| Todo lo demás | `valid` | Pasar al LLM |

### Paso 5 — Extraer datos (por página válida)
El LLM recibe: la página actual + el item en construcción (si existe) + el `FormatDescriptor`. Devuelve:
- Clasificación de la página
- Items ya completos para guardar
- El item parcial que sigue acumulándose

### Paso 6 — Items multi-página
El agente mantiene un `itemEnProgreso` que se llena conforme llegan páginas del mismo item:

```
Página 5: "ITEM 1001 — Sillón"      → item_start        → guardar como itemEnProgreso
Página 6: "cont. material, código"   → item_continuation → agregar datos al mismo item
Página 7: "ITEM 1002 — Mesa"         → item_start        → ITEM 1001 queda completo ✓
```

### Paso 7 — Finalizar
Al terminar todas las páginas, el item en progreso se cierra y guarda. Se escribe el resultado final.

---

## Checkpoint y Reanudación

Después de cada página procesada, el agente persiste su estado en disco. Si el proceso falla (timeout, error de red, reinicio), al relanzarlo:

1. Lee el checkpoint
2. Salta la calibración (ya está guardada)
3. Continúa desde la última página procesada

Esto es crítico en documentos con cientos de páginas.

---

## Dos LLMs, Dos Roles

| LLM | Tarea | Config |
|---|---|---|
| **Calibración** | Detectar estructura del documento | `CALIBRATE_LLM_PROVIDER` / `CALIBRATE_LLM_MODEL` |
| **Extracción** | Extraer datos por página | `EXTRACT_LLM_PROVIDER` / `EXTRACT_LLM_MODEL` |

La calibración corre una sola vez por documento. La extracción corre por cada página válida — por eso conviene usar un modelo local rápido (Ollama) para extracción.

---

## Estructura de Archivos

```
libs/data-extraction/src/
├── agent/
│   ├── nodes/
│   │   ├── load-pages.node.ts        # Lee page_N.md del disco
│   │   ├── preprocess-page.node.ts   # Limpieza OCR
│   │   ├── calibrate-format.node.ts  # LLM: detectar formato del documento
│   │   ├── filter-page.node.ts       # Heurísticas: skip noise/toc/drawing
│   │   ├── extract-page.node.ts      # LLM: extraer datos FF&E por página
│   │   └── finalize-items.node.ts    # Flush itemEnProgreso, checkpoint final
│   ├── prompts/
│   │   ├── calibration.prompt.ts
│   │   └── extraction.prompt.ts
│   ├── types/
│   │   └── extraction.types.ts       # Todos los tipos del dominio
│   ├── checkpoint.service.ts
│   ├── extraction.state.ts           # LangChain Annotation.Root state
│   └── extraction.graph.ts           # Grafo + aristas condicionales
├── data-extraction.module.ts
├── data-extraction.service.ts        # Entry point: extract()
└── index.ts
```

---

## Estado del Grafo

| Campo | Tipo | Reducer | Descripción |
|---|---|---|---|
| `jobOutputPath` | `string` | replace | Directorio raíz del job |
| `sourceFile` | `string` | replace | Ruta al PDF original |
| `totalPages` | `number` | replace | Total de páginas cargadas |
| `formatDescriptor` | `FormatDescriptor \| null` | replace | Formato detectado por LLM |
| `pages` | `PageContent[]` | replace | Todas las páginas con texto raw + limpio |
| `currentPageIndex` | `number` | replace | Índice de la página en proceso |
| `pageClassification` | `PageClassification` | replace | Clasificación de la página actual |
| `itemEnProgreso` | `PartialSpecbookItem \| null` | replace | Item acumulándose entre páginas |
| `extractedItems` | `SpecbookItem[]` | **append** | Items completos |
| `skippedPages` | `number[]` | **append** | Páginas filtradas |
| `errors` | `ExtractionError[]` | **append** | Errores por página |
| `pagesProcessed` | `number` | replace | Páginas enviadas al LLM |
| `checkpointDir` | `string` | replace | Ruta al directorio de checkpoint |
| `isResuming` | `boolean` | replace | True si se reanudó desde checkpoint |

---

## Flujo del Grafo

```
START
  ↓
loadPages
  ↓
preprocessPages
  ↓
  ├─ isResuming=false → calibrateFormat ─┐
  └─ isResuming=true  ──────────────────┤
                                         ↓
                                     filterPage ◄──────────────────┐
                                         │                          │
                          ┌──────────────┼──────────────┐          │
                          │              │              │          │
                        valid      noise/toc/drawing    end        │
                          │              │              │          │
                          ↓             skip        finalizeItems  │
                      extractPage        │                ↓        │
                          │             └──────────────► END      │
                          └─── más páginas ───────────────────────┘
```

**Aristas condicionales:**

| Desde | Condición | Hacia |
|---|---|---|
| `preprocessPages` | `isResuming` | `calibrateFormat` / `filterPage` |
| `filterPage` | `pageClassification` | `extractPage` / `filterPage` / `finalizeItems` |
| `extractPage` | `currentPageIndex < totalPages` | `filterPage` / `finalizeItems` |

---

## Nodos

### `LoadPagesNode`
- Lee archivos `{jobOutputPath}/pages/page_N.md` (ordenados numéricamente)
- Extrae referencias de imagen via `!\[.*?\]\((.*?)\)`
- Setea `pages[]` y `totalPages`

### `PreprocessPageNode`
- Aplica todas las limpiezas deterministas al `cleanText` de cada página
- Si `formatDescriptor` está disponible, aplica también el patrón `footerText`

### `CalibrateFormatNode`
- Solo corre en extracción fresca (`isResuming=false`)
- Envía las primeras 5 páginas al `CALIBRATE_MODEL_PROVIDER`
- Guarda resultado en `{checkpointDir}/format_descriptor.json`
- En caso de fallo: usa descriptor vacío (extracción continúa degradada)

**`FormatDescriptor`:**
```typescript
{
  itemStartSignal: string;           // texto que indica inicio de item
  pagesPerItem: number | 'variable';
  continuationSignal: string;        // cómo distinguir continuación vs nuevo item
  itemEndSignal: string;
  noisePatterns: string[];           // descripciones de páginas a ignorar
  tocPatterns: string[];
  footerText: string;                // texto de pie a eliminar siempre
  knownFields: string[];             // campos observados en las primeras páginas
  ocrArtifacts: string[];
  itemIdPattern: string;
  notes: string;
}
```

### `FilterPageNode`
- Sin LLM — solo heurísticas
- Páginas skipped se agregan a `skippedPages[]` y el índice avanza
- Los patrones de `formatDescriptor.noisePatterns` complementan las heurísticas base

### `ExtractPageNode`
- Construye system prompt desde `formatDescriptor` + schema completo de `SpecbookItem`
- Llama al `EXTRACT_MODEL_PROVIDER` (temperature=0), reintenta una vez si el JSON falla
- Máquina de estados del item: `item_start` con `itemEnProgreso` existente → finaliza el item anterior primero
- Llama `checkpointService.persistPageResult()` después de cada página
- Llama `onProgress(percentage, message)` callback

**Respuesta del LLM:**
```typescript
{
  pageClassification: 'item_start' | 'item_continuation' | 'noise' | 'toc' | 'drawing';
  completedItems: SpecbookItem[];
  itemEnProgreso: PartialSpecbookItem | null;
}
```

### `FinalizeItemsNode`
- Hace flush del `itemEnProgreso` si no es null
- Llama `checkpointService.persistFinal()`
- Registra resumen de extracción en log

---

## Checkpoint Service

### Archivos escritos

| Archivo | Contenido |
|---|---|
| `checkpoint.json` | Snapshot de estado (versión, índices, conteos, itemEnProgreso) |
| `format_descriptor.json` | FormatDescriptor detectado |
| `items.json` | `SpecbookItem[]` hasta el momento |
| `errors.json` | `ExtractionError[]` hasta el momento |

Escritura atómica: escribe a `.tmp` → rename (evita checkpoints corruptos si el proceso muere durante escritura).

### Lógica de reanudación
1. Verificar si existe `{jobOutputPath}/extraction/checkpoint.json`
2. Si existe Y `currentPageIndex < totalPages` → modo resume:
   - Setea `isResuming = true`
   - Carga `formatDescriptor`, `items`, `errors` al estado inicial
   - Setea `currentPageIndex` desde el checkpoint
3. El grafo salta `calibrateFormat` y va directo a `filterPage`

---

## Schema: SpecbookItem

```typescript
interface SpecbookItem {
  itemId: string | null;
  itemName: string;
  specType: 'fixture' | 'fabric' | 'casegood' | 'lighting' | 'drapery' | 'seating' | 'mirror' | 'miscellaneous';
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
  pages: number[];        // números de página (1-based) que abarca el item
  sourceFile: string | null;
}
```

---

## API de Entrada (`DataExtractionService`)

```typescript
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

Llamado por `LlmProcessor` en `apps/orchestrator` (BullMQ `LLM_QUEUE`).

---

## Contexto de Cola

```
ORCHESTRATOR_QUEUE
  → PDF_TO_MD_QUEUE  (parser Python — genera pages/)
  → LLM_QUEUE        (DataExtractionService.extract)
```

`LlmProcessor` recibe `{ outputDir, sourceFile }`, llama `extract()`, reenvía progreso via BullMQ job progress updates.

---

## Agent Tracing

El grafo se invoca con `AgentTraceCallbackFactory`. Registra todas las llamadas LLM en `{jobOutputPath}/logs/agent-trace.log`.
