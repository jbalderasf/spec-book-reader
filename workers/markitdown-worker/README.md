# markitdown-worker

Worker Python que convierte PDFs a Markdown usando [MarkItDown](https://github.com/microsoft/markitdown). Emite eventos JSON-line por stdout para integrarse con el pipeline de `spec-book-reader`.

## Setup

```bash
# Desde la raíz del repo o desde workers/markitdown-worker/
cd workers/markitdown-worker
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## Uso

### Modo worker (integración con NestJS)

```bash
OUT_PATH=./out .venv/bin/python3.12 main.py convert-pdf-job <ruta-al-pdf>
```

Con opciones:

```bash
.venv/bin/python3.12 main.py convert-pdf-job <ruta-al-pdf> \
  --id <job-uuid> \
  --single-file \
  --extract-images
```

| Opción | Descripción | Default |
|--------|-------------|---------|
| `--id` | UUID del job | auto-generado |
| `--output-dir` | Directorio base de salida | `$OUT_PATH` o `./out` |
| `--single-file` | Combina todas las páginas en `output.md` | per-page |
| `--extract-images` | Extrae imágenes embebidas a `images/` | desactivado |

### Verificar instalación

```bash
.venv/bin/python3.12 main.py info
```

## Variables de entorno

| Variable | Descripción | Default |
|----------|-------------|---------|
| `OUT_PATH` | Directorio base de salida | `./out` |
| `MARKITDOWN_WORKER_PATH` | Path al script (override desde NestJS) | `workers/markitdown-worker/main.py` |
| `MARKITDOWN_PYTHON` | Path al binario Python (override) | `.venv/bin/python3.12` relativo al script |

## Salida JSON-line

```jsonl
{"type": "progress", "percentage": 5, "step": "Iniciando conversión (6 páginas)"}
{"type": "progress", "percentage": 100, "step": "Completado"}
{"type": "completed", "outputFile": "out/<jobId>/output.md", "outputDir": "out/<jobId>", "jobId": "<uuid>", "totalPages": 6}
{"type": "error", "message": "descripción del error"}
```
