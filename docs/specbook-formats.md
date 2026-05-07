# Análisis de Estructura de Specbooks

**Fecha:** 2026-04-19  
**PDFs analizados:** 4  
**Carpeta de salida:** `out/` (archivos `.md` generados por el pipeline `pdf-to-md`)

---

## 1. Mapeo de carpetas a PDFs

| Carpeta (`out/`) | PDF original | Páginas | Items estimados |
|------------------|-------------|---------|----------------|
| `15b5ebd1-8849-4990-89a4-5472ad96a9f3` | Ritz Carlton Grand Cayman (Fabric) (1).pdf | 62 | 34 |
| `a8907824-9ece-47e7-a06b-d56666797529` | Ritz Carlton Grand Cayman (Casegoods).pdf | 148 | 80 |
| `e84cddcb-a111-4f91-bb6c-2925c3a28844` | 2020-01-14 Splits FFE.pdf | 93 | 74 (incluye TOC) |
| `3c6e51ce-...` / `dedaa910-...` / `fc18ac97-...` | A Spec Book.pdf | 70 | 27 |

> Los tres folders con A_Spec_Book son runs duplicados del mismo PDF.

---

## 2. Páginas por item

**Ningún item cabe en una sola página. Siempre son múltiples.**

| PDF | Páginas/item promedio | Rango |
|-----|-----------------------|-------|
| A Spec Book | 2.6 | 2 páginas exactas |
| Fabric | 1.8 | 1–3 páginas |
| Casegoods | 1.9 | 1–3 páginas |
| Splits FFE | 1.3 | 1–4 páginas |

---

## 3. ¿Puede haber más de un item en una sola página?

**No.** En ningún PDF se encontró una página donde termine un item y empiece otro. Los límites son siempre limpios entre páginas.

---

## 4. Señales de inicio de item (por formato)

| Formato | Señal en el MD convertido |
|---------|--------------------------|
| **A Spec Book** (Marzipan) | Línea de texto: `Project Name: **RITZ-CARLTON...**` seguida de `Item Number: **BF-101-BF**` |
| **Fabric / Casegoods** (Champalimaud) | Fila de tabla markdown: `\|Project #:\|...\|Item Number:\|...` — la presencia de esta fila indica Page 1 del item |
| **Splits FFE** (Wimberly) | Bloque bold al inicio de página: `**ITEM: 10-202**` seguido de línea `PROJECT: YOTEL - DC PROJECT #: 195019` |

---

## 5. Señales de continuación de item (misma página pertenece al item anterior)

| Formato | Señal |
|---------|-------|
| **A Spec Book** | Ausencia de `Project Name:` en el texto; misma ID de item en pie de página; footer dice `**Page 2**` |
| **Fabric / Casegoods** | Ausencia de fila `\|Project #:\|`; página contiene instrucciones genéricas sin encabezado de spec |
| **Splits FFE** | Misma ID `**ITEM: {ID}**` en el encabezado; footer dice `Page X of Y` donde X < Y |

---

## 6. Páginas de ruido / sin datos de item

### Estadísticas concretas

| PDF | Páginas de ruido | % del total | Tipo |
|-----|-----------------|-------------|------|
| A Spec Book | 0 | 0% | — |
| Fabric | ~2 | 3% | Imágenes sueltas |
| Casegoods | **32** | **22%** | Fotografías de producto, dibujos técnicos, separadores en blanco |
| Splits FFE | 12 | 13% | Páginas de solo dibujo; 1 completamente en blanco (`pagina_73.md`) |

> **Casegoods es el caso más extremo**: 1 de cada 5 páginas es ruido puro.  
> Páginas de ruido confirmadas en Casegoods: `pagina_5`, `10`, `15`, `18`, `21`, `45-47`, `72-74`, `78`, `81`, `84`, `89`, `92`, `95`, `98`, `101`, `104`, `107`, `110`, `113`, `116`, `119`, `123-124`, `129`, `132`, `137`, `140`, `142`.

### Tipos de ruido identificados

| Tipo | Descripción en el MD | Acción |
|------|---------------------|--------|
| **Solo imágenes** | El archivo contiene únicamente líneas `![](...)` sin texto | Skip |
| **Casi en blanco** | Menos de 4 líneas de contenido de texto | Skip |
| **Dibujos técnicos** | Imagen + solo `Page N of M` + footer | Skip |
| **TOC / Schedule** | Tabla con columnas `ITEM #`, `ITEM`, `QUANTITY`, `STATUS` | Skip (Splits FFE páginas 1–2) |
| **Pie de firma** | El footer con dirección de firma se repite en CADA página | Strip (no skip, es parte de cada página válida también) |

### Pie de página a eliminar (por formato)

| Formato | Texto exacto del footer |
|---------|------------------------|
| Marzipan | `MARZIPAN   1700 PALM BEACH LAKES BLVD. SUITE #740 WEST PALM BEACH, FL  33401    Phone:  561 660 7637` |
| Champalimaud | `115 BROADWAY, 2ND FLOOR, NEW YORK NY 10006 USA  P: 212-807-8869  WWW.CHAMPALIMAUD.DESIGN` |
| Wimberly | No hay footer fijo por firma; usa `Report Date: {fecha}` + `Page: N` |

---

## 7. Artefactos de OCR y anomalías de parseo

### A Spec Book (Marzipan)
- **Números sueltos `51`, `52`, `53`** incrustados en medio del texto de los campos. Son separadores de columna del PDF de dos columnas que el parser no resolvió. Ejemplo: `Item Description: **TOILET** 51 Issue Date:`
- **`5<br>3`** en celdas de tablas markdown. Mismo origen — número de página del PDF original mezclado con contenido. Ejemplo: `|Item Description:|**TOILET**|5<br>3|`

### Fabric / Casegoods (Champalimaud)
- **`REVIEWDE`** en lugar de `REVIEWED` — aparece en casi todos los items en la instrucción: *"FABRIC PER SPECIFIED MANUFACTURER OR APPROVED EQUAL - MUST BE REVIEWDE & APPROVED BY ID."* Error sistemático de OCR.
- **Items completamente incompletos**: items con `Item Number:` vacío, `Project #:` vacío, `Manufacturer: TBC`. Son specs en desarrollo — válidos pero sin datos.
- **`TO BID`** como valor de Manufacturer y Source — tratar como `null`.

### Splits FFE (Wimberly)
- **Artefactos de bala decorativa `· ·`** en algunas páginas (`pagina_48.md`, `pagina_75.md`). OCR de separadores visuales del PDF.
- **`"IN PROGRESS 02/14/20"`** como texto suelto en la primera página de A Spec Book — marcador de estado del documento, no dato de item.

---

## 8. Inventario de campos por tipo de specbook

### Campos comunes a todos los formatos

| Campo | Notas |
|-------|-------|
| `itemId` | Código ID, ej. `BF-101-BF`, `10-202` |
| `itemName` | Nombre legible del item |
| `projectName` | Nombre del hotel/propiedad |
| `projectNumber` | ID numérico del proyecto |
| `issueDate` | Fecha de emisión |
| `areaName` | Área de la habitación |
| `itemQuantity` | Cantidad + unidad |
| `status` | Issued, Revised, In Progress |
| `statusDate` | Fecha del último cambio |
| `manufacturer` | Nombre, dirección, teléfono, contacto, email, web |
| `source` | Distribuidor de compra (puede ser igual al manufacturer) |
| `instructions` | Lista de instrucciones al fabricante |
| `references` | Referencias cruzadas a otros items |
| `preparedBy` | Iniciales del diseñador |

### Campos específicos: Fixtures / FF&E (Marzipan)

| Campo | Ejemplo |
|-------|---------|
| `modelNumber` | `K-3940` |
| `modelName` | `KATHRYN ONE-PIECE COMPACT ELONGATED CHAIR HEIGHT TOILET` |
| `description` | `1.28 GPF, CONCEALED TRAPWAY, QUIET-CLOSE SEAT` |
| `dimensions` | `17.5" W. X 28" D. X 28-5/8" H.` |
| `colorFinish` | `#0 WHITE` |
| `notes` | `*ADD CACHET QUIET-CLOSE SEAT #K-4636-0` |
| `codes` | `ADA; ASME A112.19.2/CSA B45.1; EPA WATERSENSE` |
| `requiredApprovals` | Seaming Diagram, Strike-Off, Finish Sample, Cutting, Shop Dwgs, Prototype, Flame Certificate |

### Campos específicos: Fabric (Champalimaud)

| Campo | Ejemplo |
|-------|---------|
| `patternNumber` | (frecuentemente vacío) |
| `patternName` | `COTTON VELVET` |
| `color` | `SAGE` |
| `width` | `140CM` |
| `repeat` | `N/A` |
| `content` | `88% COTTON, 12% PA` |
| `durability` | `40,000 RUBS` |
| `groundcloth` | (detalle de construcción) |
| `railroad` | `NO` / `YES` |
| `fireRating` | `MUST MEET ALL LOCAL CODES` |
| `soilStainTreatment` | `MUST BE TREATED FOR SOIL AND STAIN` |
| `totalQty` / `areaQty` / `bulkQty` | Yardas requeridas (frecuentemente `0 Yds.` en specs en desarrollo) |
| `itemQuantityLocations` | `KING(1)`, `QUEEN(0)` |

### Campos específicos: Casegoods (Champalimaud)

| Campo | Ejemplo |
|-------|---------|
| `description` | Narrativa larga de construcción |
| `dimensions` | `PER ID DRAWINGS` |
| `finish` | `BLACKENED IRON METAL AND WHITE OAK` |
| `edgeDetail` | `PER ID DRAWINGS` |
| `baseMaterialFinish` | `ACCENT FABRIC AT BED BASE` |
| `comColDetails` | `AT HEADBOARD - SEE ATTACHED` |
| `itemQuantityLocations` | `KING(1)`, `QUEEN(1)` |
| `requiredApprovals` | Shop Drawings, Prototype, Finish Sample |

### Campos específicos: Splits FFE (Wimberly)

| Campo | Ejemplo |
|-------|---------|
| `status` | `Issued`, `Revised` |
| `statusDate` | `01/14/2020` |
| `modelNumber` | `Control Panel DPH` |
| `finish` | `Black` |
| `dimensions` | `Refer to Custom FF&E Sketch` |
| `description` | Narrativa larga (construcción, tapizado, instrucciones) |
| `scheduleCategory` | `Casegoods`, `Drapery`, `Fabric`, `Lighting`, `Miscellaneous`, `Seating & Upholstery` |
| `pageCount` | Indicado explícitamente: `Page N of M` en el footer |
| `approvalRequirements` | Shop Drawings, Finish Samples, Prototype (texto completo de condiciones) |

---

## 9. Estrategia de extracción recomendada

### Pre-procesamiento de texto (antes del LLM)

1. **Strip del footer** — eliminar línea exacta del pie de firma (detectable por heurística de texto fijo).
2. **Corrección OCR sistemática** — `REVIEWDE` → `REVIEWED`.
3. **Strip de artefactos decorativos** — eliminar `· ·` sueltos.
4. **Normalizar `<br>` en tablas** — los `5<br>3` en celdas MD son artefactos; limpiar con regex.

### Clasificación de páginas (heurísticas sin LLM)

| Condición | Clasificación | Acción |
|-----------|--------------|--------|
| Texto < 80 caracteres (excluyendo imágenes) | `noise` | Skip |
| Solo contiene líneas `![](...)` | `noise` | Skip |
| Contiene tabla `ITEM #` + `QUANTITY` + `STATUS` | `toc` | Skip |
| Contiene footer de firma + `Page N of M` + solo imagen | `drawing` | Skip |

### Agrupación de páginas en items

- **Marzipan**: Pares de 2 páginas con mismo ID en footer. Señal de apertura: `Project Name:` + `Item Number:`.
- **Champalimaud**: Páginas consecutivas hasta que aparece `|Project #:|` en una nueva página. Señal de apertura: fila `|Project #:|`.
- **Wimberly**: Bloque `**ITEM: ID**` como apertura; `Page N of M` indica si hay más páginas del mismo item.

### Precauciones adicionales

- Números `51`, `52`, `53` y `5<br>3` en A Spec Book: artefactos de OCR, no datos.
- `TBC` / `TBD` / `TO BID` = `null` en extracción.
- `Manufacturer === Source` es frecuente — deduplicar cuando son iguales.
- Items con `itemId` vacío son **válidos** (Champalimaud specs en desarrollo).
- El Casegoods tiene un 22% de páginas ruido — el agente debe estar preparado para muchas páginas consecutivas sin datos de item.

---

## 10. Archivos de referencia

| Archivo | Descripción |
|---------|-------------|
| `ITEM_SCHEMA.json` | JSON Schema completo de un item extraído |
| `ITEM_EXAMPLE.json` | 4 ejemplos reales (uno por formato) |
| `EXTRACTION_AGENT_PLAN.md` | Plan de implementación del agente de extracción |
