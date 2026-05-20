# Specbook AI Agent — Plan de Integración

## Índice

1. [Contexto y problema actual](#1-contexto-y-problema-actual)
2. [Modelo de datos del proyecto](#2-modelo-de-datos-del-proyecto)
3. [Flujo actual del sistema](#3-flujo-actual-del-sistema)
4. [Arquitectura propuesta](#4-arquitectura-propuesta)
5. [Contrato API del agente (REST + WebSocket)](#5-contrato-api-del-agente-rest--websocket)
6. [Formato JSON de extracción](#6-formato-json-de-extracción)
7. [Endpoints a crear en InternalMVCCore](#7-endpoints-a-crear-en-internalmvccore)
8. [Especificación de UI](#8-especificación-de-ui)
9. [Requerimientos precisos al agente](#9-requerimientos-precisos-al-agente)
10. [Fases de integración](#10-fases-de-integración)
11. [Referencias de código](#11-referencias-de-código)

---

## 1. Contexto y problema actual

La ruta `/Budget/Specbook?BudgetID={id}` permite a usuarios internos capturar artículos de presupuesto a partir de un PDF (pliego de especificaciones). El proceso actual es **manual**: el usuario visualiza el PDF convertido a SVG, selecciona texto y lo pega en los campos del formulario.

**Objetivo:** Agregar un flujo paralelo impulsado por IA donde cada usuario tenga su propio **repositorio de archivos** previamente procesados, que pueda cargar en cualquier Specbook de la misma forma en que hoy se carga un PDF. El agente externo (accedido vía REST + WebSocket) es el **único responsable** de almacenar, procesar y servir la información; la aplicación web actúa como cliente del agente.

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

### Principio central

El agente externo es la **única fuente de verdad** sobre los archivos del repositorio. La aplicación web es un cliente del agente; no almacena metadata de archivos en su propia BD.

### Repositorio por usuario

Cada usuario tiene su espacio propio dentro del agente. El `user_id` corresponde al ID del usuario autenticado en el sistema (`SystemUser.UserID`). Todas las operaciones del agente requieren `user_id` para aislar los datos entre usuarios.

```
Repositorio del agente
└── users/
    └── {user_id}/
        ├── files/
        │   ├── {file_id}.pdf          ← PDF fuente
        │   └── {file_id}.json         ← JSON extraído
        └── metadata.json              ← índice de archivos del usuario
```

### Flujo propuesto (nuevo)

```
Usuario abre /Budget/Specbook?BudgetID={id}
      ↓
Hace clic en botón "AI"
      ↓
Se abre el repositorio personal del usuario
  → GET /SpecbookRepository/Files   (proxy hacia agente)
  → Muestra tabla con archivos del usuario: nombre, estado, fecha
      ↓
Opción A — El usuario sube un PDF nuevo:
  POST /SpecbookRepository/Upload   (proxy hacia agente)
  → App abre WebSocket al agente para recibir progreso
  → Tabla actualiza en tiempo real: Pendiente → Procesando (%) → Listo
      ↓
Opción B — El usuario selecciona un archivo ya procesado:
  GET /SpecbookRepository/Result/{fileId}  (proxy hacia agente)
  → App recibe el JSON de extracción
      ↓
Vista de revisión (/SpecbookRepository/Review)
  → Tabla editable con items extraídos
  → Usuario asigna RoomID, VendorID, etc. mediante dropdowns con catálogos
      ↓
POST /SpecbookRepository/ImportItems
  → Llama a SaveBudgetItem por cada item confirmado
  → Reporta cuáles fallaron
```

### Componentes a desarrollar en InternalMVCCore

```
InternalMVCCore/
├── Controllers/
│   └── SpecbookRepositoryController.cs   ← proxy + orquestador
├── Views/
│   └── SpecbookRepository/
│       ├── _RepositoryModal.cshtml       ← modal con tabla de archivos
│       └── Review.cshtml                 ← revisión de items extraídos
└── Models/
    └── SpecbookRepository/
        ├── AgentFileModel.cs             ← representa un archivo del agente
        ├── AgentFileListResponse.cs      ← respuesta de GET /files del agente
        └── ReviewItemModel.cs            ← item para la vista de revisión
```

---

## 5. Contrato API del agente (REST + WebSocket)

> **El equipo del agente debe implementar exactamente esta interfaz.** La app web depende de estos contratos para todas las operaciones del repositorio.

### 5.1 Autenticación

Todas las llamadas REST incluyen el header:

```
Authorization: Bearer {api_key}
```

La `api_key` se configura en `appsettings.json` del proyecto web bajo la clave `AgentApiKey`.

### 5.2 REST — Gestión de archivos

#### `POST /api/v1/files`

Sube un PDF para procesamiento. Inicia el trabajo de extracción de forma **asíncrona**.

**Request:** `multipart/form-data`

| Campo | Tipo | Requerido | Descripción |
|---|---|---|---|
| `user_id` | string | ✅ | ID del usuario dueño del archivo |
| `file` | binary | ✅ | Archivo PDF |
| `original_name` | string | ✅ | Nombre original del archivo (para mostrar en UI) |
| `budget_context` | string (JSON) | — | Contexto del presupuesto (ver §9.2) |

**Response `202 Accepted`:**

```json
{
  "file_id": "a3f9b2c1-4d5e-6f7a-8b9c-0d1e2f3a4b5c",
  "user_id": "1234",
  "original_name": "hotel_spec_v2.pdf",
  "status": "pending",
  "created_at": "2026-05-15T14:30:00Z"
}
```

---

#### `GET /api/v1/files?user_id={userId}`

Lista todos los archivos del usuario con su estado actual.

**Response `200 OK`:**

```json
{
  "user_id": "1234",
  "files": [
    {
      "file_id": "a3f9b2c1-...",
      "original_name": "hotel_spec_v2.pdf",
      "status": "completed",
      "progress": 100,
      "item_count": 47,
      "created_at": "2026-05-15T14:30:00Z",
      "completed_at": "2026-05-15T14:32:15Z",
      "error_message": null
    },
    {
      "file_id": "b4e8c3d2-...",
      "original_name": "resort_os&e.pdf",
      "status": "processing",
      "progress": 62,
      "item_count": null,
      "created_at": "2026-05-15T15:00:00Z",
      "completed_at": null,
      "error_message": null
    }
  ]
}
```

**Valores posibles de `status`:**

| Valor | Descripción |
|---|---|
| `pending` | En cola, aún no iniciado |
| `processing` | En proceso; `progress` indica % completado (0–100) |
| `completed` | Extracción finalizada; `item_count` indica total de items |
| `failed` | Error; `error_message` contiene el detalle |

---

#### `GET /api/v1/files/{fileId}/status`

Estado puntual de un archivo. Útil para polling cuando no hay WebSocket disponible.

**Response `200 OK`:**

```json
{
  "file_id": "a3f9b2c1-...",
  "status": "processing",
  "progress": 45,
  "stage": "extracting_items",
  "message": "Procesando página 8 de 18"
}
```

**Valores posibles de `stage`:**

| Valor | Descripción |
|---|---|
| `queued` | Esperando worker |
| `reading_pdf` | Extrayendo texto e imágenes del PDF |
| `extracting_items` | IA identificando y estructurando los items |
| `validating` | Validando campos contra restricciones (§9.1) |
| `saving` | Guardando resultado |
| `done` | Finalizado |

---

#### `GET /api/v1/files/{fileId}/result`

Retorna el JSON de extracción completo. Solo disponible cuando `status = "completed"`.

**Response `200 OK`:** Ver §6 (Formato JSON de extracción).

**Response `409 Conflict`** si el archivo no ha terminado:

```json
{ "error": "file_not_ready", "status": "processing", "progress": 62 }
```

---

#### `DELETE /api/v1/files/{fileId}`

Elimina el archivo PDF fuente, el JSON de resultado y todos los metadatos del archivo.

**Request header requerido:** `X-User-Id: {userId}` — el agente debe verificar que el archivo pertenece al usuario antes de eliminar.

**Response `204 No Content`**

**Response `403 Forbidden`** si el `user_id` no coincide con el dueño del archivo.

---

### 5.3 WebSocket — Progreso en tiempo real

El WebSocket permite recibir actualizaciones de progreso sin polling.

**Endpoint de conexión:**

```
ws://{agent-host}/api/v1/ws
```

**Autenticación:** El cliente envía el token como query param en la URL de conexión:

```
ws://{agent-host}/api/v1/ws?token={api_key}&user_id={userId}
```

#### Mensajes del cliente → agente

**Suscribirse a un archivo:**

```json
{
  "action": "subscribe",
  "file_id": "a3f9b2c1-..."
}
```

**Cancelar suscripción:**

```json
{
  "action": "unsubscribe",
  "file_id": "a3f9b2c1-..."
}
```

#### Mensajes del agente → cliente

**Actualización de progreso:**

```json
{
  "type": "progress",
  "file_id": "a3f9b2c1-...",
  "progress": 45,
  "stage": "extracting_items",
  "message": "Procesando página 8 de 18"
}
```

**Procesamiento completado:**

```json
{
  "type": "completed",
  "file_id": "a3f9b2c1-...",
  "item_count": 47,
  "completed_at": "2026-05-15T14:32:15Z"
}
```

**Error en procesamiento:**

```json
{
  "type": "error",
  "file_id": "a3f9b2c1-...",
  "error_code": "pdf_parse_failed",
  "message": "El archivo está protegido con contraseña"
}
```

**Códigos de error posibles (`error_code`):**

| Código | Descripción |
|---|---|
| `pdf_parse_failed` | No se pudo leer el PDF (corrupto, protegido) |
| `no_items_found` | El agente no encontró items de spec en el documento |
| `extraction_timeout` | Tiempo de procesamiento excedido |
| `storage_error` | Fallo al guardar el resultado |

#### Comportamiento esperado del WebSocket

- La conexión se mantiene abierta mientras el repositorio está visible.
- Si el cliente se desconecta y reconecta, el agente no envía eventos pasados; el cliente debe llamar `GET /api/v1/files?user_id={userId}` para sincronizar el estado actual.
- El agente debe tolerar múltiples conexiones simultáneas del mismo usuario (e.g., múltiples pestañas).

---

## 6. Formato JSON de extracción

El agente genera este JSON como resultado de procesar un PDF. Se obtiene via `GET /api/v1/files/{fileId}/result`.

```json
{
  "file_id": "a3f9b2c1-...",
  "source_file": "hotel_spec_v2.pdf",
  "extracted_at": "2026-05-15T14:32:15Z",
  "page_count": 18,
  "item_count": 47,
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

### 6.1 Mapeo al `BudgetItemModel`

| Campo JSON del agente | Campo `BudgetItemModel` | Notas |
|---|---|---|
| `description` | `Description` | Requerido |
| `quantity` | `Quantity` | Requerido |
| `uom_code` | `UOMCode` | Requerido; validar contra catálogo |
| `unit_price` | `UnitPrice` | Requerido |
| `currency_code` | `CurrencyCode` | Requerido; default del presupuesto si falta |
| `control_no` | `ControlNo` | Requerido; solo dígitos, máx. 8 chars |
| `alpha_control_no` | `AlphaControlNo` | Máx. 5 chars alfanuméricos |
| `reference_no` | `ReferenceNo` | Número de modelo del fabricante |
| `reference_no2` | `ReferenceNo2` | Referencia alternativa |
| `spec_price` | `SpecPrice` | Precio de spec/catálogo |
| `line_item_instruction` | `LineItemInstruction` | Instrucciones especiales |
| `lead_time` | `LeadTime` | String "0"–"99" semanas |
| `freight` | `Freight` | Default `true` |
| `taxable` | `Taxable` | Default `true` |
| `purchase_fee` | `PurchaseFee` | Default `true` |
| `allowance` | `Allowance` | Default `false` |

### 6.2 Campos que el usuario asigna en la vista de revisión (no extraíbles del PDF)

El agente **no incluye** estos campos; el usuario los asigna en la vista de revisión usando los catálogos del presupuesto:

| Campo `BudgetItemModel` | Fuente en revisión |
|---|---|
| `RoomID` | Dropdown de `RoomTypes` del presupuesto |
| `GroupingCodesID` | MultiSelect de `Groupingcodes` del presupuesto |
| `VendorID` | Dropdown de proveedores |
| `ShipToAddressID` | Dropdown de `CustomerAddresses` |
| `LogisticID` | Dropdown de logística |
| `Status` | Dropdown de estados |
| `CommodityID` / `CommodityID2` | Dropdowns de `Commodities` (el agente provee `commodity_hint` como sugerencia) |
| `BudgetID` | Inyectado automáticamente desde la URL del Specbook |

---

## 7. Endpoints a crear en InternalMVCCore

El controlador `SpecbookRepositoryController` actúa como **proxy autenticado** hacia el agente. No almacena datos propios; traduce las llamadas del navegador en llamadas al agente usando el `HttpClient` configurado con `AgentApiKey`.

### 7.1 `GET /SpecbookRepository/Files`

**Propósito:** Obtiene la lista de archivos del usuario autenticado.

**Flujo interno:**
1. Obtener `userId = SystemUser.UserID.ToString()`
2. Llamar `GET {AgentBaseUrl}/api/v1/files?user_id={userId}`
3. Deserializar respuesta a `AgentFileListResponse`
4. Retornar JSON al browser

**Response:** `AgentFileListResponse` serializado como JSON.

---

### 7.2 `POST /SpecbookRepository/Upload`

**Propósito:** Recibe un PDF del browser y lo reenvía al agente con el contexto del presupuesto.

**Request:** `multipart/form-data` con campos `PdfFile` (IFormFile) y `BudgetID` (int).

**Flujo interno:**
1. Validar que `PdfFile` no es nulo y es PDF (`application/pdf`)
2. Obtener catálogos del presupuesto: `UnitOfMeasures`, `Currencies` (para armar `budget_context`)
3. Construir `multipart/form-data` para el agente:
   - `user_id` = `SystemUser.UserID.ToString()`
   - `original_name` = `PdfFile.FileName`
   - `file` = stream del PDF
   - `budget_context` = JSON con `budget_id`, `default_currency`, `available_uom_codes`
4. `POST {AgentBaseUrl}/api/v1/files`
5. Retornar la respuesta `202` del agente al browser

**Response:** `{ "file_id": "...", "status": "pending" }` (directo del agente)

---

### 7.3 `GET /SpecbookRepository/Status/{fileId}`

**Propósito:** Estado puntual para polling (fallback cuando WebSocket no está disponible).

**Flujo interno:**
1. Llamar `GET {AgentBaseUrl}/api/v1/files/{fileId}/status`
2. Retornar JSON del agente tal cual

**Response:** `{ "file_id", "status", "progress", "stage", "message" }`

---

### 7.4 `GET /SpecbookRepository/Result/{fileId}?BudgetID={id}`

**Propósito:** Obtiene el JSON de extracción del agente y lo enriquece con los catálogos del presupuesto para la vista de revisión.

**Flujo interno:**
1. Llamar `GET {AgentBaseUrl}/api/v1/files/{fileId}/result`
2. Si `409`, retornar error al browser
3. Cargar catálogos del presupuesto: `RoomTypes`, `UnitOfMeasures`, `Currencies`, `Commodities`, `Groupingcodes`
4. Construir `ReviewViewModel` con los items del agente más los catálogos
5. Retornar JSON al browser (si es AJAX) o renderizar vista (si navegación directa)

---

### 7.5 `DELETE /SpecbookRepository/Delete/{fileId}`

**Propósito:** Elimina un archivo del repositorio del usuario.

**Flujo interno:**
1. Llamar `DELETE {AgentBaseUrl}/api/v1/files/{fileId}` con header `X-User-Id: {userId}`
2. Retornar `{ "ok": true }` o `{ "ok": false, "error": "..." }`

---

### 7.6 `POST /SpecbookRepository/ImportItems`

**Propósito:** Guarda masivamente los items revisados llamando a `SaveBudgetItem` por cada uno.

**Request body:**

```json
{
  "budget_id": 12345,
  "items": [
    {
      "Description": "Lounge Chair",
      "RoomID": 10,
      "Quantity": 4,
      "UOMCode": "EA",
      "UnitPrice": 1250.00,
      "CurrencyCode": "USD",
      "ControlNo": "10010",
      "Freight": true,
      "Taxable": true,
      "PurchaseFee": true
    }
  ]
}
```

**Flujo interno:**
1. Deserializar lista de `BudgetItemModel`
2. Para cada item: llamar `BudgetController.SaveBudgetItem` internamente (o replicar su lógica)
3. Acumular resultados
4. Retornar resumen: `{ "total": 47, "saved": 45, "failed": 2, "errors": [...] }`

**Manejo de errores:** Si un item falla, continuar con los demás. El array `errors` contiene `{ "index": 3, "description": "...", "error": "RoomID requerido" }`.

---

## 8. Especificación de UI

### 8.1 Botón "AI" en la vista Specbook

**Archivo a modificar:** `InternalMVCCore/Views/Budget/Specbook.cshtml`

El botón "AI" se coloca **inmediatamente después** del botón actual de carga de PDF. Ambos botones quedan en línea.

```html
<!-- Botón existente de carga de PDF -->
<button id="btnUploadPdf" type="button" class="k-button">
    Cargar PDF
</button>

<!-- Botón nuevo "AI" — abre el repositorio del usuario -->
<button id="btnAiRepository" type="button" class="k-button k-button-solid-primary"
        onclick="openSpecbookRepository()">
    AI
</button>
```

Al hacer clic en "AI", se abre un **Kendo Window** (modal) que carga la vista del repositorio.

```javascript
function openSpecbookRepository() {
    $("#specbookRepositoryWindow").data("kendoWindow").open().center();
}
```

El Kendo Window contiene un `<div>` que carga `_RepositoryModal.cshtml` via AJAX al abrirse.

---

### 8.2 Modal del repositorio (`_RepositoryModal.cshtml`)

**Dimensiones:** 900px × 600px (Kendo Window, redimensionable).

**Layout:**

```
┌─────────────────────────────────────────────────────────┐
│  Repositorio de Specbooks                          [×]  │
├─────────────────────────────────────────────────────────┤
│  [  Subir nuevo PDF  ]                                  │
│  ──────────────────────────────────────────────────     │
│  Archivo              │ Fecha        │ Estado │ Acciones │
│  ─────────────────────┼──────────────┼────────┼──────── │
│  hotel_spec_v2.pdf    │ 15/05/2026   │ ●Listo │ [Cargar] │
│  resort_ose.pdf       │ 15/05/2026   │ ◌ 62%  │ [—]      │
│  lobby_ffe.pdf        │ 14/05/2026   │ ✕Error │ [Reinten]│
└─────────────────────────────────────────────────────────┘
```

**Columnas de la tabla Kendo Grid:**

| Columna | Campo | Ancho | Notas |
|---|---|---|---|
| Archivo | `original_name` | 300px | Texto truncado con tooltip |
| Fecha | `created_at` | 120px | Formato `dd/MM/yyyy HH:mm` |
| Estado | `status` + `progress` | 150px | Badge de color + barra de progreso cuando `processing` |
| Items | `item_count` | 70px | Número o `—` si no está listo |
| Acciones | — | 120px | Botón "Cargar" (solo si `completed`) + botón "Eliminar" |

**Estados visuales (badges):**

| `status` | Color | Texto mostrado |
|---|---|---|
| `pending` | Gris | Pendiente |
| `processing` | Azul | `{progress}%` + barra de progreso |
| `completed` | Verde | Listo |
| `failed` | Rojo | Error (con tooltip de `error_message`) |

**Botón "Subir nuevo PDF":** Abre un Kendo Upload inline dentro del modal. Al seleccionar un archivo, llama automáticamente a `POST /SpecbookRepository/Upload`. Luego abre el WebSocket para actualizar la fila en tiempo real.

**Botón "Cargar" (en fila con `completed`):** Cierra el modal y navega a `GET /SpecbookRepository/Result/{fileId}?BudgetID={BudgetID}`, que carga la vista de revisión.

---

### 8.3 Vista de revisión (`Review.cshtml`)

Página completa (no modal). URL: `/SpecbookRepository/Review?FileId={fileId}&BudgetID={id}`

**Layout:**

```
┌─────────────────────────────────────────────────────────────┐
│  Revisión: hotel_spec_v2.pdf  →  Presupuesto #12345         │
│  47 items extraídos  |  Confianza promedio: 91%             │
├───┬────────────────────┬────┬──────┬────────────┬──────┬────┤
│ # │ Descripción        │ Cto│ UOM  │ RoomID(*)  │ Qty  │ P.U│
├───┼────────────────────┼────┼──────┼────────────┼──────┼────┤
│ 1 │ Lounge Chair       │100 │ EA   │ [Dropdown] │ 4    │1250│
│ 2 │ Side Table         │101 │ EA   │ [Dropdown] │ 8    │ 450│
│ …                                                           │
├─────────────────────────────────────────────────────────────┤
│  (*) Campos marcados son requeridos antes de importar       │
│  [ Importar todos ]  [ Importar seleccionados ]  [ Cancelar]│
└─────────────────────────────────────────────────────────────┘
```

**Implementación:** Kendo Grid editable con las columnas necesarias. Las columnas de asignación obligatoria (`RoomID`) usan Kendo DropDownList con los catálogos del presupuesto.

**Validación antes de importar:** Todos los items deben tener `RoomID` asignado. Items sin `RoomID` se resaltan en amarillo y se bloquea el botón "Importar" hasta que todos estén completos. Los campos provenientes del agente con `confidence < 0.7` se resaltan en naranja indicando revisión manual recomendada.

**Columna de confianza:** Se muestra como tooltip en el número de fila (no como columna visible, para no saturar la UI).

---

## 9. Requerimientos precisos al agente

### 9.1 Restricciones de validación en campos extraídos

El agente **debe cumplir** estas reglas antes de guardar el resultado. Si un campo viola una restricción, debe corregirlo o marcarlo con `confidence = 0` para que el usuario lo revise:

| Campo | Restricción | Acción si viola |
|---|---|---|
| `control_no` | Solo dígitos, máx. 8 caracteres | Truncar a 8 dígitos; si tiene letras, mover a `alpha_control_no` |
| `alpha_control_no` | Máx. 5 caracteres alfanuméricos | Truncar a 5 |
| `uom_code` | Debe estar en la lista `available_uom_codes` del contexto | Si no coincide, usar `"EA"` y marcar `confidence = 0` |
| `currency_code` | Código ISO 4217 válido (3 letras mayúsculas) | Usar `default_currency` del contexto si falta o es inválido |
| `quantity` | Número decimal ≥ 0 | Si no se puede extraer, usar `1` y marcar `confidence = 0` |
| `lead_time` | String numérico entre "0" y "99" | Si excede 99 o no es numérico, usar `"0"` |
| `unit_price` | Número decimal ≥ 0 | Si no se puede extraer, usar `0` y marcar `confidence = 0` |

### 9.2 Contexto del presupuesto que la app provee al agente

Al hacer `POST /api/v1/files`, la app incluye el campo `budget_context`:

```json
{
  "budget_id": 12345,
  "default_currency": "USD",
  "available_uom_codes": ["EA", "LF", "SF", "PR", "SET", "LS", "GL", "SF/YD"],
  "commodity_hints": ["FF&E", "OS&E"]
}
```

El agente **debe usar** estos valores para:
- Validar y corregir `uom_code` contra `available_uom_codes`
- Usar `default_currency` cuando el PDF no especifica moneda
- Usar `commodity_hints` para inferir el tipo de artículo y poblarlo en `commodity_hint`

### 9.3 Persistencia requerida del agente

El agente debe mantener persistencia durable (no en memoria) para:

- **Metadatos de archivos:** `file_id`, `user_id`, `original_name`, `status`, `progress`, `stage`, `item_count`, `created_at`, `completed_at`, `error_message`
- **PDF fuente:** almacenado por el tiempo que el usuario no lo elimine
- **JSON de resultado:** almacenado indefinidamente hasta que el usuario lo elimine
- **Aislamiento por `user_id`:** Un usuario nunca puede acceder a archivos de otro usuario

### 9.4 Comportamiento ante reconexión WebSocket

- Cuando el cliente se reconecta y reenvía `subscribe`, el agente responde inmediatamente con el estado actual del archivo (un mensaje del tipo `progress` o `completed` o `error` según corresponda)
- El agente no almacena histórico de eventos; solo el estado actual

### 9.5 Control de concurrencia

- El agente debe poder procesar múltiples archivos de distintos usuarios en paralelo
- No hay límite de archivos por usuario, pero se recomienda que el agente implemente una cola con máximo N trabajos concurrentes (N configurable)
- Si la cola está llena, el agente responde `202` igualmente pero el archivo permanece en `pending` hasta que haya capacidad

### 9.6 Formato de `file_id`

`file_id` debe ser un UUID v4 (formato `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`). La app web lo usa como identificador opaco.

---

## 10. Fases de integración

### Fase 1 — Contrato y validación con el agente
- Entregar este documento al equipo del agente
- Definir `AgentBaseUrl` en `appsettings.json` de `InternalMVCCore`
- Hacer llamadas de prueba manuales (`curl`/Postman) a `POST /api/v1/files` y `GET /api/v1/files/{fileId}/status` con 2–3 PDFs reales
- Validar que el JSON producido mapea correctamente a `BudgetItemModel`

### Fase 2 — Proxy en InternalMVCCore
- Crear `SpecbookRepositoryController` con los endpoints de §7
- Configurar `HttpClient` con `AgentBaseUrl` y `AgentApiKey` en DI (`Program.cs`)
- Implementar serialización/deserialización de `AgentFileModel` y `AgentFileListResponse`
- Probar `POST /SpecbookRepository/Upload` y `GET /SpecbookRepository/Files` desde el browser

### Fase 3 — Modal del repositorio
- Crear `_RepositoryModal.cshtml` con el Kendo Grid de la tabla de archivos (§8.2)
- Agregar el Kendo Window y el botón "AI" en `Specbook.cshtml` (§8.1)
- Implementar el WebSocket en JavaScript del lado del browser para actualizar la tabla en tiempo real
- Implementar fallback a polling (`GET /SpecbookRepository/Status/{fileId}` cada 5s) si WebSocket no está disponible

### Fase 4 — Vista de revisión
- Crear `Review.cshtml` con el Kendo Grid editable (§8.3)
- Implementar validación del lado del cliente: resaltar items sin `RoomID` asignado
- Resaltar en naranja items con `confidence < 0.7`

### Fase 5 — Importación masiva
- Implementar `POST /SpecbookRepository/ImportItems` (§7.6)
- Manejar y mostrar errores por item
- Redirigir al Specbook original tras importación exitosa con indicador de items importados

### Fase 6 — Pulido e integración final
- Validar el flujo completo de extremo a extremo con PDFs reales
- Manejar timeouts del agente (si `status` queda en `processing` más de 10 minutos, mostrar mensaje)
- Manejar el caso de PDF ilegible o sin items

---

## 11. Referencias de código

| Archivo | Descripción |
|---|---|
| `InternalMVCCore/Controllers/SpecBookController.cs` | Controlador Specbook actual (flujo PDF→SVG) |
| `InternalMVCCore/Controllers/BudgetController.cs:1239` | `SaveBudgetItem` — guardado de un item |
| `InternalMVCCore/Controllers/BudgetController.cs:5090` | `JsonAttachment` — estructura de attachment base64 |
| `InternalMVC/Models/Budget/BudgetItemModel.cs` | ViewModel completo del item (usado en Core también) |
| `InternalMVC/Models/Budget/SpecBook.cs` | Modelo SpecBook (SVGFiles, Completed) |
| `InternalMVCCore/Views/Budget/Specbook.cshtml` | Vista principal del Specbook — aquí va el botón "AI" |
| `InternalMVCCore/Program.cs` | Registro de DI — aquí se registra el HttpClient del agente |
| `InternalMVCCore/appsettings.json` | Aquí van `AgentBaseUrl` y `AgentApiKey` |
