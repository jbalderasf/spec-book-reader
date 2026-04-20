# Plan: Agente de Extracción de Datos de Specbooks

**Fecha:** 2026-04-19  
**Destino:** `libs/data-extraction/`  
**Dependencias:** `libs/open-router` (ya existe), `@langchain/langgraph`, JSON Schema de `ITEM_SCHEMA.json`

---

## 1. Resumen ejecutivo

El agente procesa los archivos `.md` generados por el pipeline `pdf-to-md` de forma **secuencial página a página**, manteniendo en el estado del grafo el fragmento de un item que quedó incompleto al final de cada página. Al finalizar, reporta progreso usando el mismo callback `onProgress(percentage, message?)` que ya existe en el mock actual.

El agente **no asume ningún formato conocido**. Antes del loop principal, un nodo de calibración analiza las primeras páginas y le pide al LLM que describa la estructura del documento. Ese descriptor guía toda la extracción posterior. Esto hace que el agente funcione con cualquier firma de diseño, conocida o desconocida.

El texto de cada página pasa por un **pre-procesamiento determinista** antes de llegar al LLM. Esto limpia artefactos conocidos del pipeline `pdf-to-md` sin gastar tokens de LLM.

---

## 2. Ajustes y decisiones de diseño

### 2g. Checkpoints: persistencia de estado parcial en `out/{jobId}/`

Después de cada llamada LLM, el agente persiste el estado actual en disco dentro del mismo folder del job. Esto permite:
- **Inspección en tiempo real**: ver qué items se extrajeron hasta el momento
- **Reanudación tras interrupción**: si el proceso muere (timeout, error de red, reinicio), se puede continuar desde la última página procesada en lugar de empezar desde cero

#### Archivos generados en `out/{jobId}/`

```
out/{jobId}/
├── pagina_1.md              (existente, generado por pdf-to-md)
├── pagina_2.md
├── ...
├── extraction/              (nuevo folder, generado por el agente)
│   ├── checkpoint.json      (estado del grafo serializado — se sobreescribe tras cada página)
│   ├── format_descriptor.json  (resultado de calibrateFormat — se escribe una vez)
│   ├── items.json           (lista de items completos extraídos hasta ahora — se sobreescribe)
│   └── errors.json          (errores y páginas skipped — se sobreescribe)
```

#### Estructura de `checkpoint.json`

```typescript
interface ExtractionCheckpoint {
  version: 1;
  savedAt: string;              // ISO timestamp
  sourceFile: string;
  totalPages: number;
  currentPageIndex: number;     // próxima página a procesar si se reanuda
  pagesProcessed: number;
  skippedPages: number[];
  itemEnProgreso: PartialSpecbookItem | null;
  extractedItemsCount: number;  // solo el count — los items completos están en items.json
}
```

`items.json` y `errors.json` contienen los arrays completos. `checkpoint.json` contiene el estado de control del loop (no duplica los items para mantenerlo liviano).

#### Lógica de reanudación en `DataExtractionService`

Al llamar `extract()`, antes de construir el grafo:

1. Verificar si existe `out/{jobId}/extraction/checkpoint.json`
2. Si existe y `checkpoint.currentPageIndex < checkpoint.totalPages` → modo **resume**:
   - Cargar `format_descriptor.json` → saltear `calibrateFormat`
   - Cargar `items.json` → inicializar `state.extractedItems`
   - Cargar `errors.json` → inicializar `state.errors`
   - Inicializar `state.currentPageIndex = checkpoint.currentPageIndex`
   - Inicializar `state.itemEnProgreso = checkpoint.itemEnProgreso`
   - El grafo arranca directamente en `filterPage`, no en `loadPages`
3. Si no existe → modo **fresh**, flujo normal

#### Cuándo escribir el checkpoint

| Momento | Qué se escribe |
|---------|---------------|
| Después de `calibrateFormat` | `format_descriptor.json` |
| Después de cada `extractPage` exitoso | `checkpoint.json` + `items.json` + `errors.json` |
| Después de `finalizeItems` | `checkpoint.json` con `currentPageIndex = totalPages` (marca como completo) + `items.json` final |

La escritura es síncrona y atómica (escribir a archivo temporal + rename) para evitar checkpoints corruptos si el proceso muere durante la escritura.

### 2a. Autodescubrimiento de formato

No se hardcodean formatos. Un nodo de calibración corre una sola vez:

1. Lee las primeras 5 páginas del specbook
2. Llama al LLM con el `calibration.prompt`
3. Obtiene un `FormatDescriptor` JSON estructurado
4. Lo inyecta como contexto en el system prompt de todos los `extractPage`

```typescript
interface FormatDescriptor {
  itemStartSignal: string;           // cómo detectar inicio de item nuevo
  pagesPerItem: number | 'variable'; // estimado de páginas por item
  continuationSignal: string;        // cómo distinguir continuación vs nuevo item
  itemEndSignal: string;             // cómo detectar que un item terminó
  noisePatterns: string[];           // descripciones de páginas a ignorar
  tocPatterns: string[];             // descripciones de páginas de tabla de contenido
  footerText: string;                // texto de pie repetido a eliminar siempre
  knownFields: string[];             // campos observados en las primeras páginas
  ocrArtifacts: string[];            // artefactos a ignorar
  itemIdPattern: string;             // descripción del patrón de ID de item
  notes: string;                     // observaciones adicionales sobre el formato
}
```

**Fase 2 (fuera de scope):** El `FormatDescriptor` puede persistirse con una huella del documento (texto del footer, patrón de ID). La próxima vez que llegue un specbook de la misma firma, se salta la calibración.

### 2b. Pre-procesamiento determinista antes del LLM

Antes de enviar cualquier página al LLM, se aplican limpiezas de texto con costo cero:

| Transformación | Razón |
|---------------|-------|
| Strip del footer de firma (texto exacto) | Se repite en cada página, no es dato del item |
| `REVIEWDE` → `REVIEWED` | Error sistemático de OCR en specbooks Champalimaud |
| Eliminar `· ·` sueltos | Artefactos decorativos de OCR en Splits FFE |
| Normalizar `5<br>3`, `5<br>2` en celdas de tabla MD | Números de página del PDF original filtrados en celdas |
| Strip de números sueltos `51`, `52`, `53` entre campos en A Spec Book | Separadores de columna del PDF original |

Estas correcciones son **deterministas y seguras** — no dependen del formato del specbook. Se aplican siempre.

### 2c. Clasificación de páginas sin LLM antes del loop

Las páginas de ruido se filtran **antes** de gastar una llamada LLM. Heurísticas confirmadas por análisis del `out/`:

| Condición | Clasificación | Datos confirmados |
|-----------|--------------|------------------|
| Texto < 80 chars (sin contar imágenes) | `noise` | Casegoods tiene 32 páginas así (22% del PDF) |
| Solo líneas `![](...)` sin texto | `noise` | Fotografías de producto, dibujos CAD |
| Tabla con columnas `ITEM #` + `QUANTITY` + `STATUS` | `toc` | Splits FFE páginas 1–2 |
| Imagen + solo `Page N of M` + footer | `drawing` | Splits FFE páginas de dibujo |

El `FormatDescriptor.noisePatterns` descubierto en calibración **complementa** estas heurísticas base.

### 2d. Clasificación + extracción en una sola llamada LLM por página

Una sola llamada por página devuelve clasificación + datos. El LLM emite `LLMPageOutput` como JSON estricto.

### 2e. `item_en_progreso` como JSON parcial estructurado

Se guarda el JSON parcial ya parseado (no texto crudo). El LLM recibe contexto estructurado en la siguiente iteración — reduce errores de interpretación, especialmente en items de 3–4 páginas (Splits FFE).

### 2f. Flush automático al detectar nuevo item con carry-over pendiente

Si el LLM detecta inicio de nuevo item y `itemEnProgreso != null`, el nodo cierra el item anterior primero.

---

## 3. Estructura de archivos

```
libs/data-extraction/src/
├── index.ts
├── data-extraction.module.ts         (NestJS module, importa OpenrouterModule)
├── data-extraction.service.ts        (API pública: detect resume vs fresh, llama al grafo)
└── agent/
    ├── extraction.graph.ts           (definición del grafo LangGraph)
    ├── extraction.state.ts           (tipos de estado + anotaciones del grafo)
    ├── checkpoint.service.ts         (leer/escribir archivos en out/{jobId}/extraction/)
    ├── nodes/
    │   ├── load-pages.node.ts        (lee todos los pagina_N.md del folder)
    │   ├── preprocess-page.node.ts   (limpiezas deterministas: OCR, footer, artefactos)
    │   ├── calibrate-format.node.ts  (LLM con primeras 5 páginas → FormatDescriptor + persiste)
    │   ├── filter-page.node.ts       (heurísticas sin LLM + FormatDescriptor → skip o continuar)
    │   ├── extract-page.node.ts      (llamada LLM principal + persiste checkpoint tras cada página)
    │   └── finalize-items.node.ts    (flush del último itemEnProgreso + checkpoint final)
    ├── prompts/
    │   ├── calibration.prompt.ts     (prompt para autodescubrimiento de formato)
    │   └── extraction.prompt.ts      (prompt base con slot {{formatDescriptor}} dinámico)
    └── types/
        └── extraction.types.ts       (SpecbookItem, PartialItem, FormatDescriptor,
                                       PageClassification, LLMPageOutput, ExtractionState,
                                       ExtractionCheckpoint)
```

---

## 4. Estado del grafo (LangGraph)

```typescript
interface ExtractionState {
  // Configuración
  jobOutputPath: string;
  sourceFile: string;
  totalPages: number;

  // Formato autodescubierto
  formatDescriptor: FormatDescriptor | null;

  // Loop de páginas
  pages: PageContent[];           // todos los pagina_N.md pre-cargados y pre-procesados
  currentPageIndex: number;

  // Carry-over
  itemEnProgreso: PartialSpecbookItem | null;

  // Resultados
  extractedItems: SpecbookItem[];
  skippedPages: number[];
  errors: ExtractionError[];

  // Progreso
  pagesProcessed: number;

  // Persistencia
  checkpointDir: string;          // out/{jobId}/extraction/
  isResuming: boolean;            // true si se reanudó desde checkpoint
}

interface PageContent {
  pageIndex: number;      // 1-based
  filePath: string;
  rawText: string;        // texto original del .md
  cleanText: string;      // texto tras pre-procesamiento determinista
  imageRefs: string[];
}

interface LLMPageOutput {
  pageClassification: 'item_start' | 'item_continuation' | 'noise' | 'toc' | 'drawing';
  completedItems: SpecbookItem[];
  itemEnProgreso: PartialSpecbookItem | null;
}
```

---

## 5. Flujo del grafo

```
DataExtractionService.extract()
  │
  │  ¿Existe out/{jobId}/extraction/checkpoint.json?
  │  ¿Y currentPageIndex < totalPages?
  ├─ SÍ → modo RESUME: carga checkpoint + items + errors + formatDescriptor
  │        inicializa state desde checkpoint, salta a [filterPage]
  └─ NO → modo FRESH: inicia desde [loadPages]

        │
        ▼ (FRESH)
[loadPages]
  │  Lee todos los pagina_N.md del jobOutputPath
  │  Puebla state.pages[] con rawText e imageRefs
  │  Setea state.totalPages
  │
  ▼
[preprocessPages]
  │  Para cada página: limpiezas deterministas → cleanText
  │  Strip footer, REVIEWDE→REVIEWED, artefactos OCR, 5<br>N, números sueltos
  │  Sin LLM, costo cero
  │
  ▼
[calibrateFormat]
  │  Toma cleanText de pages[0..4]
  │  Llama LLM con calibration.prompt
  │  Guarda state.formatDescriptor
  │  → Persiste: out/{jobId}/extraction/format_descriptor.json
  │
  ▼
[filterPage]  ◄──────────────────────────────────────────────────┐
  │  Evalúa pages[currentPageIndex].cleanText                    │
  │  Aplica heurísticas + formatDescriptor.noisePatterns         │
  │  → noise/toc/drawing: incrementa currentPageIndex, vuelve   │
  │  → página válida: pasa a extractPage                        │
  │                                                             │
  ▼                                                             │
[extractPage]                                                    │
  │  Llama LLM con:                                             │
  │    - extraction.prompt con {{formatDescriptor}} relleno     │
  │    - itemEnProgreso actual (JSON parcial o null)            │
  │    - cleanText de la página actual                          │
  │  Parsea LLMPageOutput                                       │
  │  completedItems[] → agrega a state.extractedItems           │
  │  Actualiza state.itemEnProgreso                             │
  │  Incrementa currentPageIndex y pagesProcessed               │
  │  → Persiste: checkpoint.json + items.json + errors.json     │
  │  Llama onProgress(pagesProcessed/totalPages*100,            │
  │                   `Página ${idx} de ${total} procesada`)    │
  │                                                             │
  ▼                                                             │
[routeNext] ── ¿más páginas? ─────────────────────────────────────┘
  │
  │ no quedan páginas
  ▼
[finalizeItems]
  │  Si itemEnProgreso != null → agrega como item completo
  │  → Persiste: checkpoint.json (currentPageIndex = totalPages) + items.json final
  │
  ▼
END → retorna state.extractedItems[]
```

**Arista condicional:**
```typescript
function routeNext(state: ExtractionState): 'filterPage' | 'finalizeItems' {
  return state.currentPageIndex < state.totalPages ? 'filterPage' : 'finalizeItems';
}
```

---

## 6. Prompts

### `calibration.prompt.ts`
- Rol: analizador de documentos FF&E
- Input: cleanText de las primeras 5 páginas
- Task: identificar estructura del documento y producir `FormatDescriptor` JSON
- Instrucciones clave:
  - "Identifica el texto exacto que señala el inicio de un nuevo item"
  - "Identifica el texto exacto del pie de página que se repite en cada hoja"
  - "Describe qué páginas son ruido o tablas de contenido"
  - "Si no puedes determinar un campo con certeza, usa tu mejor hipótesis"
- Output: `FormatDescriptor` JSON estricto

### `extraction.prompt.ts`
- Rol: extractor de datos de especificaciones FF&E
- Slot dinámico `{{formatDescriptor}}`: JSON del descriptor de calibración
- Incluye JSON Schema completo de `SpecbookItem`
- Instrucciones fijas:
  - "Si `itemEnProgreso` no es null, es el fragmento del item de la página anterior; complétalo con la información del inicio de esta página si corresponde"
  - "Nunca inventes datos. Campo no visible en la página = `null`"
  - "El texto `{{formatDescriptor.footerText}}` no es dato del item, ignóralo"
  - "Los artefactos `{{formatDescriptor.ocrArtifacts}}` no son datos, ignóralos"
  - "Un item está completo cuando ves su señal de fin: `{{formatDescriptor.itemEndSignal}}`"
- Output: `LLMPageOutput` JSON estricto

---

## 7. API pública: `DataExtractionService`

Mock actual:
```typescript
extract(onProgress: (percentage: number) => void): Promise<{ success: boolean }>
```

Nueva firma:
```typescript
extract(
  jobOutputPath: string,
  sourceFile: string,
  onProgress: (percentage: number, message?: string) => void
): Promise<ExtractionResult>

interface ExtractionResult {
  success: boolean;
  items: SpecbookItem[];
  errors: ExtractionError[];
  totalPages: number;
  pagesProcessed: number;
  skippedPages: number;
  formatDescriptor: FormatDescriptor;  // para debug y persistencia futura (Fase 2)
}
```

---

## 8. Integración con el worker LLM

El processor del `LLM_QUEUE` (actualmente stub) instancia `DataExtractionService`. El `StateJobPayload.data` debe incluir:

```typescript
{
  jobOutputPath: string;  // ruta al folder out/{jobId}/ generado por pdf-to-md
  sourceFile: string;     // nombre del PDF original
}
```

El processor reporta progreso hacia arriba con `QueueEvents`, igual que `PdfToMdProcessor`.

---

## 9. Cambio necesario en `OpenrouterService`

`temperature` está hardcodeado a `0.8`. Para extracción estructurada se necesita `temperature: 0`:

```typescript
getModel(options?: { temperature?: number }): BaseChatModel {
  return new ChatOpenAI({
    temperature: options?.temperature ?? 0.8,
    ...
  });
}
```

`calibrateFormat` y `extractPage` llaman `getModel({ temperature: 0 })`.

---

## 10. Dependencias a instalar

```bash
npm install @langchain/langgraph
# @langchain/core y @langchain/openai ya están instalados via libs/open-router
```

---

## 11. Casos edge confirmados por análisis de `out/`

| Caso | Origen confirmado | Manejo |
|------|------------------|--------|
| 32 páginas de solo imágenes en Casegoods (22% del PDF) | `a8907824/pagina_5.md`, `10.md`, etc. | Heurística pre-LLM → `noise`, skip |
| Tabla de contenido en páginas 1–2 de Splits FFE | `e84cddcb/pagina_1.md`, `pagina_2.md` | Heurística `toc` → skip |
| 1 página completamente en blanco (`pagina_73.md`) | Splits FFE | Heurística `noise` → skip |
| Artefacto `REVIEWDE` sistemático | Todos los items de Fabric y Casegoods | Pre-procesamiento determinista |
| `5<br>2`, `5<br>3` en celdas de tabla | A Spec Book | Pre-procesamiento determinista |
| Números sueltos `51`, `52`, `53` en texto | A Spec Book | Pre-procesamiento determinista |
| Artefactos `· ·` | Splits FFE `pagina_48.md`, `pagina_75.md` | Pre-procesamiento determinista |
| Items con `itemId` null | Fabric y Casegoods incompletos | Válidos, se guardan con `itemId: null` |
| `TBC` / `TBD` / `TO BID` como valor | Champalimaud | Mapear a `null` en extracción |
| Items de 3–4 páginas | Splits FFE (ej. TV Panel) | Carry-over acumula JSON parcial por iteración |
| Último item del specbook | Todos | `finalizeItems` hace flush de `itemEnProgreso` |
| LLM retorna JSON inválido | Cualquiera | Retry 1 vez; si falla → `ExtractionError`, skip página, continuar |
| Calibración con descriptor incompleto | Formato desconocido extremo | Modo degradado: extracción sin contexto de formato específico |
| Documento no es specbook (PDF equivocado) | — | Calibración produce descriptor vago; `errors` reporta warning |

---

## 12. Orden de implementación

1. `extraction.types.ts` — todos los tipos: `SpecbookItem`, `PartialSpecbookItem`, `FormatDescriptor`, `LLMPageOutput`, `ExtractionState`, `ExtractionCheckpoint`, `ExtractionResult`
2. `checkpoint.service.ts` — leer/escribir los 4 archivos del folder `extraction/`, lógica de escritura atómica (temp + rename)
3. `load-pages.node.ts` — sin LLM, testeable inmediatamente
4. `preprocess-page.node.ts` — sin LLM, testeable con los archivos de `out/`
5. `filter-page.node.ts` — heurísticas sin LLM
6. `calibration.prompt.ts` + `calibrate-format.node.ts` — primera llamada LLM real, persiste `format_descriptor.json`
7. `extraction.prompt.ts` — prompt base con slot dinámico
8. `extract-page.node.ts` — nodo principal del loop, persiste checkpoint tras cada página
9. `finalize-items.node.ts` — flush final, persiste checkpoint final
10. `extraction.graph.ts` — ensamblar el grafo completo
11. `data-extraction.service.ts` — lógica de detección fresh vs resume, wrapear el grafo
12. Ajuste `temperature` en `OpenrouterService`
13. Integración en el worker `LLM_QUEUE`
