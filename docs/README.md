# Specbook AI Agent — Plan de Integración

## Índice

1. [Contexto y problema actual](#1-contexto-y-problema-actual)
2. [Modelo de datos del proyecto](#2-modelo-de-datos-del-proyecto)
3. [Flujo actual del sistema](#3-flujo-actual-del-sistema)
4. [Arquitectura propuesta](#4-arquitectura-propuesta)
5. [Formato JSON esperado del agente](#5-formato-json-esperado-del-agente)
6. [Endpoints a crear en InternalMVCCore](#6-endpoints-a-crear-en-internalmvccore)
7. [Ajustes requeridos al agente](#7-ajustes-requeridos-al-agente)
8. [Fases de integración](#8-fases-de-integración)

---

## 1. Contexto y problema actual

La ruta `/Budget/Specbook?BudgetID={id}` permite a usuarios internos capturar artículos de presupuesto a partir de un PDF (pliego de especificaciones). El proceso actual es **manual**: el usuario visualiza el PDF convertido a SVG, selecciona texto y lo pega en los campos del formulario.

**Objetivo:** Reemplazar ese proceso manual con un agente de IA que lea el PDF y genere un array JSON de items ya extraídos, listos para revisión y guardado masivo.

---

## 2. Modelo de datos del proyecto

### 2.1 `BudgetItemModel` (ViewModel principal)

Ubicación: `InternalMVC/Models/Budget/BudgetItemModel.cs`

Este es el modelo que recibe el endpoint `POST /Budget/SaveBudgetItem`. El JSON que produce el agente **debe poder mapearse** a este modelo.

| Propiedad | Tipo C# | Requerido | Descripción |
|---|---|---|---|
| `BudgetID` | `double` | ✅ | ID del presupuesto al que pertenece el item |
| `BudgetItemID` | `double` | — | `0` para items nuevos |
| `RoomID` | `double` | ✅ | ID del tipo de cuarto/área (ver catálogo) |
| `Description` | `string` | ✅ | Descripción del artículo |
| `Quantity` | `decimal?` | ✅ | Cantidad por cuarto (≥ 0) |
| `UOMCode` | `string` | ✅ | Código de unidad de medida (ej. `"EA"`, `"LF"`) |
| `UnitPrice` | `double?` | ✅ | Precio unitario |
| `SpecPrice` | `double?` | — | Precio de lista del spec |
| `CurrencyCode` | `string` | ✅ | Código de moneda (ej. `"USD"`) |
| `ControlNo` | `string` | ✅ | Número de control (máx. 8 dígitos numéricos) |
| `AlphaControlNo` | `string` | — | Sufijo alfanumérico del control (máx. 5 chars) |
| `ReferenceNo` | `string` | — | Referencia del fabricante / número de modelo |
| `ReferenceNo2` | `string` | — | Referencia alternativa / número de modelo 2 |
| `LineItemInstruction` | `string` | — | Instrucciones especiales del item |
| `Freight` | `bool` | — | Incluye flete (default `true` en Specbook) |
| `Taxable` | `bool` | — | Sujeto a impuesto (default `true`) |
| `PurchaseFee` | `bool` | — | Aplica tarifa de compra (default `true`) |
| `Allowance` | `bool` | — | Es allowance |
| `Placeholder` | `bool` | — | Es placeholder temporal |
| `RedFlag` | `bool` | — | Marcado con bandera roja |
| `VendorID` | `decimal?` | — | ID del proveedor |
| `ShipToAddressID` | `decimal?` | — | ID de dirección de envío |
| `LogisticID` | `decimal?` | — | ID de logística |
| `Status` | `string` | — | Estado del item |
| `GroupingCodesID` | `List<double>` | — | IDs de códigos de agrupación |
| `MarkFor` | `string` | — | Campo "Mark For" |
| `CommodityID` | `int?` | — | ID de categoría de commodity (tipo 1) |
| `CommodityID2` | `int?` | — | ID de categoría de commodity (tipo 2) |
| `LeadTime` | `string` | — | Tiempo de entrega (0–99 semanas) |
| `NeededBy` | `DateTime?` | — | Fecha requerida |
| `PayOnlyByCreditCard` | `bool` | — | Solo pago con tarjeta de crédito |
| `Attachments` | `List<string>` | — | JSON strings de imágenes en base64 (ver §2.2) |
| `AttachmentsDescriptions` | `List<string>` | — | Nombres/descripciones de cada attachment |

### 2.2 Estructura del attachment JSON (campo `Attachments[]`)

Cada elemento de `Attachments` es un string serializado con esta estructura:

```json
{
  "isPdf": false,
  "image": "data:image/png;base64,iVBORw0KGgo...",
  "from": 0,
  "to": 0
}
```

Para exportar un rango de páginas del PDF como PDF adjunto:

```json
{
  "isPdf": true,
  "image": "",
  "from": 1,
  "to": 3
}
```

### 2.3 Entidad `BudgetItem` (dominio, `LLinx.Entities`)

El `BudgetItemModel` se convierte a `BudgetItem` antes de llamar al servicio WCF `InternalBudgetSaveItem`. Los campos booleanos del modelo se almacenan como `int` (0/1) en la entidad.

### 2.4 Catálogos disponibles en el formulario Specbook

El controlador carga estos catálogos en `ViewBag` al abrir el Specbook:

| Catálogo | Fuente | Descripción |
|---|---|---|
| `RoomTypes` | `BudgetClient.RoomTypeListAsync(BudgetID)` | Tipos de cuarto/área del presupuesto |
| `UnitOfMeasures` | `BudgetClient.ListUnitOfMeasureAsync()` | UOMs (dimensión) |
| `Currencies` | `SearchClient.GetCurrencyListAsync()` | Monedas |
| `Commodities` | `AdminClient.GetCommoditiesAsync()` | Categorías de commodity |
| `Groupingcodes` | `BudgetClient.GroupingCodeListAsync(BudgetID)` | Códigos de agrupación |
| `ProductTemplatesFFE` | `BudgetClient.ListProductTemplateAsync("FF&E")` | Plantillas FF&E |
| `ProductTemplatesOSE` | `BudgetClient.ListProductTemplateAsync("OS&E")` | Plantillas OS&E |
| `CustomerAddresses` | `BudgetClient.InternalBudgetGetShippingAddressesAsync()` | Direcciones de envío |

---

## 3. Flujo actual del sistema

```
Usuario sube PDF
      ↓
POST /Budget/UploadPdf2
  → Almacena el PDF en cloud storage: /SpecBooks/{random16}{ext}
  → Llama a SpecBookJobSubmit(JobType=CONVERT)
  → Guarda SpecBookJobID en Session
      ↓
GET /Budget/PollSpecBookJobStatus  (polling cada 15s)
  → Llama a SpecBookJobRead()
  → Retorna { Ok, Completed }
      ↓
GET /Budget/SpecBookContent  (cuando Completed=true)
  → Lee OutputFiles (array JSON de rutas SVG)
  → Devuelve primeras 2 páginas SVG
      ↓
Usuario lee el PDF visualizado como SVG
  → Selecciona texto → pega en campos del formulario
  → Selecciona imágenes → se agregan como attachments base64
      ↓
POST /Budget/SaveBudgetItem
  → Valida BudgetItemModel
  → Llama a InternalBudgetSaveItem()
  → Procesa attachments (imágenes base64 o exportaciones PDF)
  → Retorna { Saved, ErrorMessage }
```

---

## 4. Arquitectura propuesta

### Fase 1 — Repositorio de Specbooks JSON

```
Usuario sube PDF al repositorio
      ↓
Agente de IA lee el PDF (endpoint/websocket externo)
      ↓
Agente genera JSON con array de items
      ↓
JSON guardado en cloud storage: /SpecbooksJson/{uuid}.json
Metadata guardada en BD (tabla SpecbookJson o similar)
      ↓
Usuario en /Budget/Specbook selecciona un JSON guardado
      ↓
Items del JSON se pre-cargan en el formulario para revisión/edición
      ↓
Usuario confirma y se guardan masivamente
```

### Componentes a desarrollar

```
InternalMVCCore/
├── Controllers/
│   └── SpecbookJsonController.cs     ← nuevo: gestión del repositorio JSON
├── Views/
│   └── SpecbookJson/
│       ├── Index.cshtml              ← lista de JSONs guardados
│       └── Review.cshtml             ← revisión de items extraídos
└── Models/
    └── SpecbookJson/
        ├── SpecbookJsonUploadModel.cs
        └── SpecbookJsonItemModel.cs  ← mapeo del JSON del agente
```

---

## 5. Formato JSON esperado del agente

El agente debe generar un JSON que el sistema pueda mapear a `BudgetItemModel[]`. Se propone el siguiente esquema:

```json
{
  "source_file": "nombre-del-pdf.pdf",
  "extracted_at": "2026-05-07T00:00:00Z",
  "items": [
    {
      "description": "Lounge Chair, upholstered",
      "reference_no": "LC-2024-A",
      "reference_no2": "MFR-SKU-999",
      "quantity": 4,
      "uom_code": "EA",
      "unit_price": 1250.00,
      "spec_price": 1500.00,
      "currency_code": "USD",
      "control_no": "10010",
      "alpha_control_no": "A",
      "line_item_instruction": "Fabric: COM required",
      "freight": true,
      "taxable": true,
      "purchase_fee": true,
      "allowance": false,
      "lead_time": "12",
      "commodity_hint": "FF&E",
      "page_references": [3, 4],
      "confidence": 0.92,
      "notes": "Precio estimado, verificar con proveedor"
    }
  ]
}
```

### Campos críticos para el guardado (mínimo viable)

| Campo JSON del agente | Campo `BudgetItemModel` | Notas |
|---|---|---|
| `description` | `Description` | Requerido |
| `quantity` | `Quantity` | Requerido |
| `uom_code` | `UOMCode` | Requerido; validar contra catálogo |
| `unit_price` | `UnitPrice` | Requerido |
| `currency_code` | `CurrencyCode` | Requerido; default del presupuesto |
| `control_no` | `ControlNo` | Requerido; debe ser numérico ≤ 8 dígitos |
| `reference_no` | `ReferenceNo` | Número de modelo del fabricante |
| `reference_no2` | `ReferenceNo2` | Referencia alternativa |
| `spec_price` | `SpecPrice` | Precio de spec/catálogo |
| `line_item_instruction` | `LineItemInstruction` | Instrucciones especiales |
| `lead_time` | `LeadTime` | Cadena "0"–"99" semanas |

### Campos que el usuario asigna (no extraíbles del PDF)

Estos campos no pueden ser extraídos del PDF por el agente; el usuario los asigna al revisar:

- `RoomID` — depende de la estructura de cuartos de **ese** presupuesto específico
- `GroupingCodesID` — códigos internos del presupuesto
- `VendorID` — asignación de proveedor
- `ShipToAddressID` — dirección de envío
- `LogisticID` — asignación logística
- `Status` — estado del item

---

## 6. Endpoints a crear en InternalMVCCore

### 6.1 `SpecbookJsonController`

#### `GET /SpecbookJson/Index`
Lista todos los JSONs guardados, filtrable por nombre/fecha.

#### `POST /SpecbookJson/Upload`
Recibe un PDF, lo envía al agente externo, y guarda el JSON resultante.

**Request:** `multipart/form-data` con campo `PdfFile`

**Flujo interno:**
1. Guardar PDF en cloud: `/SpecbooksSource/{uuid}.pdf`
2. Llamar al agente vía endpoint/websocket con la ruta del archivo
3. Recibir JSON del agente
4. Guardar JSON en cloud: `/SpecbooksJson/{uuid}.json`
5. Guardar metadata en BD (nombre, fecha, ruta)
6. Retornar ID del JSON guardado

#### `GET /SpecbookJson/Status/{jobId}`
Polling del estado del trabajo del agente (análogo al `PollSpecBookJobStatus` existente).

**Response:**
```json
{ "ok": true, "completed": false, "progress": 45 }
```

#### `GET /SpecbookJson/Preview/{jsonId}?BudgetID={id}`
Retorna los items del JSON enriquecidos con los catálogos del presupuesto para la vista de revisión.

#### `POST /SpecbookJson/ImportItems`
Recibe el array de items revisados y los guarda masivamente llamando a `SaveBudgetItem` por cada item.

**Request body:**
```json
{
  "budget_id": 12345,
  "items": [ /* BudgetItemModel[] con RoomID y campos asignados */ ]
}
```

---

## 7. Ajustes requeridos al agente

El agente externo necesita conocer estos detalles para generar un JSON compatible:

### 7.1 Campos obligatorios con restricciones

| Campo | Restricción |
|---|---|
| `control_no` | Solo dígitos, máximo 8 caracteres |
| `alpha_control_no` | Máximo 5 caracteres alfanuméricos |
| `uom_code` | Debe coincidir con valores del catálogo UOM del sistema |
| `currency_code` | Código ISO 4217 (ej. `"USD"`, `"EUR"`, `"MXN"`) |
| `quantity` | Número decimal ≥ 0 |
| `lead_time` | String numérico entre 0 y 99 |

### 7.2 Información de contexto que el sistema puede proveer al agente

Antes de enviar el PDF, el sistema puede enviar al agente:

```json
{
  "budget_id": 12345,
  "default_currency": "USD",
  "available_uom_codes": ["EA", "LF", "SF", "PR", "SET"],
  "commodity_hints": ["FF&E", "OS&E"]
}
```

### 7.3 Campos de diagnóstico sugeridos (para la revisión)

El agente debería incluir en cada item:

- `confidence` (float 0–1): confianza en la extracción
- `page_references` (int[]): páginas del PDF donde se encontró la información
- `notes` (string): observaciones del agente sobre el item

---

## 8. Fases de integración

### Fase 1 — Ajuste del agente al modelo de datos
- Proveer al equipo del agente este documento
- Ajustar el output JSON del agente al esquema definido en §5
- Validar con 2–3 PDFs de specbook reales

### Fase 2 — Repositorio de JSONs (PDF → JSON almacenado)
- Crear endpoint de upload en `SpecbookJsonController`
- Integrar la llamada al agente (endpoint/websocket)
- Implementar polling de estado
- Guardar JSON resultante en cloud storage

### Fase 3 — UI de revisión
- Crear vista `SpecbookJson/Index` con lista de JSONs disponibles
- Crear vista `SpecbookJson/Review` con tabla editable de items extraídos
- Los campos que el usuario debe asignar (`RoomID`, `VendorID`, etc.) aparecen como dropdowns con los catálogos del presupuesto

### Fase 4 — Importación masiva
- Endpoint `POST /SpecbookJson/ImportItems` que llama a `SaveBudgetItem` en loop
- Manejo de errores por item (mostrar cuáles fallaron)
- Integración con la vista existente `/Budget/Specbook` como flujo alternativo

### Fase 5 — Integración completa en Specbook
- Agregar botón "Importar desde Agente" en `/Budget/Specbook`
- Flujo opcional: usuario puede seguir usando el proceso manual o usar el agente

---

## Referencias de código

| Archivo | Descripción |
|---|---|
| `InternalMVCCore/Controllers/SpecBookController.cs` | Controlador Specbook actual (flujo PDF→SVG) |
| `InternalMVCCore/Controllers/BudgetController.cs:1239` | `SaveBudgetItem` — guardado de un item |
| `InternalMVCCore/Controllers/BudgetController.cs:5090` | `JsonAttachment` — estructura de attachment base64 |
| `InternalMVC/Models/Budget/BudgetItemModel.cs` | ViewModel completo del item (usado en Core también) |
| `InternalMVC/Models/Budget/SpecBook.cs` | Modelo SpecBook (SVGFiles, Completed) |
| `InternalMVCCore/Views/Budget/Specbook.cshtml` | Vista principal del Specbook |
