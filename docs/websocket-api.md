# WebSocket API — Integración Frontend

Referencia para conectar un cliente frontend al servidor HTTP del spec-book-reader.

**Base URL:** `http://localhost:3000`  
**Swagger:** `http://localhost:3000/api`

---

## WebSocket

El servidor usa Socket.IO. No hay rooms ni autenticación — todos los eventos se emiten a todos los clientes conectados.

```javascript
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000');

socket.on('connect', () => {
  console.log('conectado:', socket.id);
});
```

### Eventos recibidos del servidor

#### `process:created`
Emitido inmediatamente después de `POST /processes` exitoso.

```json
{ "processId": "uuid-del-proceso" }
```

#### `process:progress`
Emitido durante la ejecución mientras el job reporta avance.

```json
{
  "processId": "uuid-del-proceso",
  "step": "Procesando archivo pdf...",
  "percentage": 42
}
```

`step` tiene dos valores posibles:
- `"Procesando archivo pdf..."` — etapa PDF to markdown
- `"Extrayendo datos..."` — etapa LLM

#### `process:status`
Emitido cuando el job cambia a estado terminal.

```json
{
  "processId": "uuid-del-proceso",
  "status": "completed"
}
```

`status` puede ser `"completed"` o `"failed"`.

> `paused` y `cancelled` **no** se emiten por WebSocket — son resultado de acciones REST iniciadas por el usuario. Actualizar el estado local directamente con la respuesta del endpoint.

---

## REST API

### `POST /processes` — Lanzar proceso

**Body:**
```json
{
  "pdfUrl": "/ruta/absoluta/al/archivo.pdf",
  "converterType": "markitdown",
  "pageRanges": "1-100"
}
```

| Campo | Tipo | Requerido | Descripción |
|---|---|---|---|
| `pdfUrl` | string | Sí | Ruta absoluta al PDF en el servidor |
| `converterType` | `pdf-to-md` \| `markitdown` | No | Sobreescribe `PDF_CONVERTER_TYPE` del `.env` |
| `pageRanges` | string | No | Ej: `"1-10,25-30"` |

**Response `201`:**
```json
{ "processId": "550e8400-e29b-41d4-a716-446655440000" }
```

---

### `POST /processes/upload` — Subir PDF y lanzar

```bash
curl -X POST http://localhost:3000/processes/upload \
  -F "file=@/ruta/al/specbook.pdf" \
  -F "pageRanges=1-50,80-100"
```

| Campo | Tipo | Requerido |
|---|---|---|
| `file` | File | Sí |
| `converterType` | string | No |
| `pageRanges` | string | No |

**Response `201`:** `{ "processId": "..." }`

---

### `GET /processes` — Listar procesos

**Response `200`:** array de `ProcessState`

```json
[
  {
    "processId": "uuid",
    "orchestratorJobId": "bullmq-job-id",
    "status": "running",
    "currentStep": "pdf-to-md",
    "currentJobId": "otro-bullmq-id",
    "currentQueue": "pdf-to-md",
    "pdfUrl": "/ruta/archivo.pdf",
    "outputDir": null,
    "sessionId": "uuid",
    "channel": "web",
    "channelId": "uuid",
    "createdAt": "2026-04-21T10:00:00.000Z",
    "updatedAt": "2026-04-21T10:00:05.000Z",
    "error": null
  }
]
```

**Campos relevantes para el UI:**

| Campo | Uso |
|---|---|
| `processId` | Identificador para todas las operaciones |
| `status` | `running \| paused \| cancelled \| completed \| failed` |
| `currentStep` | `pdf-to-md \| llm \| null` |
| `pdfUrl` | Nombre de archivo a mostrar |
| `createdAt` | Mostrar edad del proceso |
| `error` | Mensaje de error si `status === 'failed'` |

---

### `GET /processes/:id` — Obtener proceso

**Response `200`:** objeto `ProcessState`
**Response `404`:** proceso no encontrado

---

### `PATCH /processes/:id/pause` — Pausar

Solo funciona si `status === 'running'`. Sin body.

**Response `200`:** `ProcessState` con `status: 'paused'`
**Response `400`:** si el proceso no está en ejecución

---

### `PATCH /processes/:id/resume` — Reanudar

Solo funciona si `status === 'paused'`. Sin body.

**Response `200`:** `ProcessState` con `status: 'running'`
**Response `400`:** si el proceso no está pausado

---

### `DELETE /processes/:id` — Cancelar

Funciona en cualquier estado (idempotente si ya está cancelado). Sin body.

**Response `200`:** `ProcessState` con `status: 'cancelled'`

---

### `GET /processes/:id/items` — Items extraídos

Devuelve `SpecbookItem[]`. Vacío si la extracción no terminó.

---

### `GET /processes/:id/checkpoint` — Estado interno del agente

Estado del checkpoint de extracción. Útil para diagnosticar procesos interrumpidos.

---

### `GET /processes/:id/pdf` — Descargar PDF

```bash
curl http://localhost:3000/processes/<id>/pdf --output specbook.pdf
```

---

## Flujo recomendado en el cliente

```
1. Al montar la app:
   → GET /processes  → cargar lista inicial

2. Suscribirse a WebSocket:
   → socket.on('process:progress')  → actualizar % en la tarjeta correcta
   → socket.on('process:status')    → actualizar status en la tarjeta correcta
   → socket.on('process:created')   → agregar nueva tarjeta

3. Al hacer submit del formulario:
   → POST /processes  → recibir processId
   → agregar tarjeta optimista con status 'running'
   (process:created llegará también por WS — manejar deduplicación)

4. Botón Pausar:
   → PATCH /processes/:id/pause
   → en la respuesta, actualizar status local a 'paused'

5. Botón Reanudar:
   → PATCH /processes/:id/resume
   → en la respuesta, actualizar status local a 'running'

6. Botón Cancelar:
   → DELETE /processes/:id
   → en la respuesta, actualizar status local a 'cancelled'

7. Lógica de botones por status:
   running   → [Pausar] [Cancelar]
   paused    → [Reanudar] [Cancelar]
   completed → sin botones
   failed    → sin botones (mostrar error)
   cancelled → sin botones
```

---

## Manejo de errores REST

Todos los errores retornan:

```json
{
  "statusCode": 400,
  "message": "No se puede pausar: estado actual es \"completed\"",
  "error": "Bad Request"
}
```

Mostrar `message` al usuario en casos `400`. Para `404` mostrar mensaje genérico.

---

## Prueba con wscat

```bash
npm install -g wscat
wscat -c "ws://localhost:3000/socket.io/?EIO=4&transport=websocket"
```
