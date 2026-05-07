# Spec Book Reader

Pipeline para extraer items FF&E de libros de especificaciones hoteleros en PDF.

Convierte el PDF a Markdown, detecta el formato del documento y extrae cada item estructurado mediante LLM.

**Documentación adicional:**
- [`docs/extraction-agent.md`](docs/extraction-agent.md) — Referencia técnica del agente de extracción LangGraph
- [`docs/websocket-api.md`](docs/websocket-api.md) — WebSocket events y guía de integración frontend
- [`docs/specbook-formats.md`](docs/specbook-formats.md) — Análisis de formatos de specbooks (OCR, campos, señales)

---

## Requisitos

- Node.js 20+
- Redis
- Python 3.12 (para los workers de conversión de PDF)
- Workers de conversión instalados y con venv configurado

---

## Servicios

El sistema corre como tres procesos independientes. Levanta los tres en terminales separadas:

```bash
# 1. Servidor HTTP (puerto 3000)
npm run start:dev

# 2. Procesador de colas (puerto 4100)
npm run start:orchestrator

# 3. CLI (comandos bajo demanda)
npx nest start cli -- <comando>
```

---

## Configuración (.env)

```env
# ─── Infraestructura ──────────────────────────────────────────────
ORCHESTRATOR_PORT=4100
REDIS_HOST=localhost
REDIS_PORT=6379

# ─── Rutas de salida ──────────────────────────────────────────────
OUT_PATH=out           # directorio donde se guardan los resultados
UPLOADS_PATH=uploads   # directorio donde se guardan los PDFs subidos por HTTP

# ─── Converter de PDF ─────────────────────────────────────────────
PDF_CONVERTER_TYPE=markitdown   # pdf-to-md | markitdown (default: pdf-to-md)

# Workers Python
MARKITDOWN_WORKER_PATH=../markitdown-worker/main.py
MARKITDOWN_PYTHON=../markitdown-worker/.venv/bin/python3.12
# PDF_PARSER_PATH=../pdf-to-md-parser/main.py   # solo si usas pdf-to-md

# ─── LLM de Calibración ───────────────────────────────────────────
# Se llama una vez por documento para detectar el formato
CALIBRATE_LLM_PROVIDER=openrouter          # openrouter | ollama | claude
CALIBRATE_LLM_MODEL=nvidia/nemotron-3-super-120b-a12b:free

# ─── LLM de Extracción ────────────────────────────────────────────
# Se llama por cada página válida
EXTRACT_LLM_PROVIDER=ollama                # openrouter | ollama | claude
EXTRACT_LLM_MODEL=llama3.2
EXTRACT_BATCH_SIZE=1                       # páginas por llamada al LLM

# ─── Rangos de páginas (opcional) ─────────────────────────────────
# Procesa solo las páginas indicadas. Si no se define, procesa todo el documento.
# Formato: inicio-fin separado por comas. Ej: 1-10,25-30,50-60
# EXTRACT_PAGE_RANGES=

# ─── API Keys ─────────────────────────────────────────────────────
OPENROUTER_API_KEY=sk-or-v1-...
CLAUDE_API_KEY=sk-ant-api03-...
OLLAMA_URL=http://localhost:11434
```

---

## CLI

Todos los comandos se ejecutan con:

```bash
npx nest start cli -- <comando> [argumentos] [opciones]
```

---

### `read-specbook` — Pipeline completo

Convierte el PDF a Markdown y extrae los items FF&E. Es el comando principal.

```bash
npx nest start cli -- read-specbook <rutaPDF> [opciones]
```

**Opciones:**

| Flag | Descripción |
|------|-------------|
| `--id <jobId>` | Reanuda un proceso existente (requiere UUID del proceso) |
| `--converter <tipo>` | `pdf-to-md` o `markitdown`. Sobreescribe `PDF_CONVERTER_TYPE` del `.env` |
| `--page-ranges <rangos>` | Ej: `"1-10,25-30"`. Sobreescribe `EXTRACT_PAGE_RANGES` del `.env` |

**Ejemplos:**

```bash
# Procesar PDF desde cero
npx nest start cli -- read-specbook /ruta/al/specbook.pdf
npx nest start cli -- read-specbook "/Users/jothanbalderasflores/Projects/Parker/spec-book-reader/specbooks/2026- Guest Tower Specs_FF&E Progress_260331 (1).pdf"

# Forzar converter específico
npx nest start cli -- read-specbook /ruta/al/specbook.pdf --converter markitdown

# Solo extraer páginas 1 a 50
npx nest start cli -- read-specbook /ruta/al/specbook.pdf --page-ranges "1-50"

# Múltiples rangos de páginas
npx nest start cli -- read-specbook /ruta/al/specbook.pdf --page-ranges "1-10,40-60,80-100"

# Reanudar proceso interrumpido
npx nest start cli -- read-specbook --id 550e8400-e29b-41d4-a716-446655440000

# Reanudar con PDF (si no hay checkpoint guardado)
npx nest start cli -- read-specbook /ruta/al/specbook.pdf --id 550e8400-e29b-41d4-a716-446655440000
```

**Salida al completar:**

```
  ✓ Procesamiento completado
  Directorio:  out/550e8400-e29b-41d4-a716-446655440000
  Páginas:     247
  Items:       183
  Procesadas:  241
  Omitidas:    6
```

---

### `convert-pdf` — Solo conversión PDF

Convierte el PDF a archivos Markdown por página sin ejecutar extracción LLM.
Usa el converter configurado en `PDF_CONVERTER_TYPE`.

```bash
npx nest start cli -- convert-pdf <rutaPDF> [opciones]
```

**Opciones:**

| Flag | Descripción |
|------|-------------|
| `--single-file` | Combina todas las páginas en un solo archivo Markdown |

**Ejemplos:**

```bash
# Conversión estándar (página por página)
npx nest start cli -- convert-pdf /ruta/al/specbook.pdf

# Todo en un solo archivo
npx nest start cli -- convert-pdf /ruta/al/specbook.pdf --single-file
```

---

### `process` — Gestión de procesos

Administra los procesos del pipeline.

```bash
npx nest start cli -- process <subcomando> [opciones]
```

**Subcomandos:**

| Subcomando | Descripción |
|------------|-------------|
| `list` | Lista todos los procesos con su estado |
| `status <processId>` | Muestra el detalle de un proceso |
| `pause <processId>` | Pausa un proceso en ejecución |
| `resume <processId>` | Reanuda un proceso pausado |
| `cancel <processId>` | Cancela un proceso |
| `dedup <processId>` | Elimina items duplicados del resultado |

**Ejemplos:**

```bash
npx nest start cli -- process list
npx nest start cli -- process status 550e8400-e29b-41d4-a716-446655440000
npx nest start cli -- process pause 550e8400-e29b-41d4-a716-446655440000
npx nest start cli -- process resume 550e8400-e29b-41d4-a716-446655440000
npx nest start cli -- process cancel 550e8400-e29b-41d4-a716-446655440000
npx nest start cli -- process dedup 550e8400-e29b-41d4-a716-446655440000
```

---

### `jobs` — Gestión de colas BullMQ

Administración de las colas internas (para debugging).

```bash
npx nest start cli -- jobs <subcomando>
```

| Subcomando | Descripción |
|------------|-------------|
| `list` | Lista todos los jobs en las colas |
| `pause` | Pausa la cola |
| `resume` | Reanuda la cola |
| `cancel <jobId>` | Cancela un job específico |
| `drain` | Vacía la cola de jobs pendientes |

---

## HTTP API

El servidor corre en `http://localhost:3000`. Swagger disponible en `http://localhost:3000/api`.

---

### `POST /processes` — Lanzar proceso por ruta

Inicia el pipeline completo con un PDF ya existente en el servidor.

```bash
curl -X POST http://localhost:3000/processes \
  -H "Content-Type: application/json" \
  -d '{
    "pdfUrl": "/ruta/absoluta/al/specbook.pdf"
  }'
```

**Body (JSON):**

| Campo | Tipo | Requerido | Descripción |
|-------|------|-----------|-------------|
| `pdfUrl` | string | Sí | Ruta absoluta al PDF en el servidor |
| `converterType` | `pdf-to-md` \| `markitdown` | No | Sobreescribe `PDF_CONVERTER_TYPE` del `.env` |
| `pageRanges` | string | No | Ej: `"1-10,25-30"`. Sobreescribe `EXTRACT_PAGE_RANGES` del `.env` |

**Respuesta:**

```json
{ "processId": "550e8400-e29b-41d4-a716-446655440000" }
```

**Ejemplos con opciones:**

```bash
# Solo páginas 1-100 con markitdown
curl -X POST http://localhost:3000/processes \
  -H "Content-Type: application/json" \
  -d '{
    "pdfUrl": "/ruta/al/specbook.pdf",
    "converterType": "markitdown",
    "pageRanges": "1-100"
  }'
```

---

### `POST /processes/upload` — Subir PDF y lanzar

Sube un archivo PDF directamente y lanza el pipeline.

```bash
curl -X POST http://localhost:3000/processes/upload \
  -F "file=@/ruta/local/specbook.pdf"
```

**Form fields:**

| Campo | Tipo | Requerido | Descripción |
|-------|------|-----------|-------------|
| `file` | File | Sí | Archivo PDF |
| `converterType` | string | No | `pdf-to-md` o `markitdown` |
| `pageRanges` | string | No | Ej: `"1-50,80-100"` |

**Ejemplos:**

```bash
# Con rangos de páginas
curl -X POST http://localhost:3000/processes/upload \
  -F "file=@/ruta/al/specbook.pdf" \
  -F "pageRanges=1-50,80-100"

# Con converter específico
curl -X POST http://localhost:3000/processes/upload \
  -F "file=@/ruta/al/specbook.pdf" \
  -F "converterType=markitdown"
```

---

### `GET /processes` — Listar procesos

```bash
curl http://localhost:3000/processes
```

---

### `GET /processes/:id` — Estado de un proceso

```bash
curl http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000
```

**Respuesta:**

```json
{
  "processId": "550e8400-e29b-41d4-a716-446655440000",
  "status": "running",
  "currentStep": "llm",
  "pdfUrl": "/ruta/al/specbook.pdf",
  "outputDir": "out/550e8400-e29b-41d4-a716-446655440000",
  "createdAt": "2024-03-15T10:00:00.000Z",
  "updatedAt": "2024-03-15T10:05:30.000Z"
}
```

**Estados posibles:** `running` | `paused` | `completed` | `failed` | `cancelled`

---

### `PATCH /processes/:id/pause` — Pausar

```bash
curl -X PATCH http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000/pause
```

---

### `PATCH /processes/:id/resume` — Reanudar

```bash
curl -X PATCH http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000/resume
```

---

### `DELETE /processes/:id` — Cancelar

```bash
curl -X DELETE http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000
```

---

### `GET /processes/:id/items` — Items extraídos

```bash
curl http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000/items
```

Devuelve array de `SpecbookItem[]`. Vacío si la extracción aún no terminó.

---

### `GET /processes/:id/checkpoint` — Checkpoint de extracción

```bash
curl http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000/checkpoint
```

Estado interno del agente de extracción. Útil para diagnosticar procesos interrumpidos.

---

### `GET /processes/:id/pdf` — Descargar PDF

```bash
curl http://localhost:3000/processes/550e8400-e29b-41d4-a716-446655440000/pdf \
  --output specbook.pdf
```

---

## Estructura de salida

Todos los resultados se guardan en `OUT_PATH/<processId>/`:

```
out/
└── 550e8400-e29b-41d4-a716-446655440000/
    ├── pages/
    │   ├── page_1.md          ← páginas del PDF convertidas
    │   ├── page_2.md
    │   └── ...
    ├── extraction/
    │   ├── items.json          ← items FF&E extraídos
    │   ├── errors.json         ← páginas con error (no detiene el proceso)
    │   ├── format_descriptor.json  ← cómo el LLM entendió el documento
    │   └── checkpoint.json     ← estado para reanudar si se interrumpe
    └── logs/
        └── agent-trace.log     ← log de todas las llamadas al LLM
```

---

## Pipeline interno

```
CLI / HTTP
  → ORCHESTRATOR_QUEUE
       → [PDF_TO_MD_QUEUE o MARKITDOWN_QUEUE]  ← según PDF_CONVERTER_TYPE
            → Python worker (spawn)
       → LLM_QUEUE
            → DataExtractionService
                 → LangGraph: loadPages → calibrateFormat → extractPage → finalizeItems
```

El orchestrator siempre convierte todo el PDF. El filtrado por `EXTRACT_PAGE_RANGES` / `--page-ranges` aplica solo al paso de extracción LLM — las páginas fuera del rango no se procesan con el modelo.
