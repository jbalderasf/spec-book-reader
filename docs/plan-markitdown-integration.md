# Plan: Integrar MarkItDown como nuevo convertidor PDF→MD

## Objetivo 1 — CLI `convert-pdf-markitdown` funcional (sin pipeline de colas)

Alcance: instalar MarkItDown en Python, crear worker Python wrapper, nueva queue/processor en NestJS, nuevo CLI command.

---

## Paso 1 — Instalar MarkItDown

**Ubicación:** directorio Python hermano del proyecto (o nuevo `markitdown-worker/`)

```bash
# Crear entorno virtual dedicado
python -m venv markitdown-worker/.venv
source markitdown-worker/.venv/bin/activate
pip install 'markitdown[pdf]'
```

Alternativa: agregar como dependencia en `pyproject.toml` si ya existe un entorno compartido con `pdf-to-md-parser`.

**Decisión requerida:** ¿Usar entorno Python existente de `pdf-to-md-parser` o entorno nuevo aislado?

---

## Paso 2 — Crear script Python wrapper `markitdown-worker/main.py`

Patrón igual a `pdf-to-md-parser/main.py`: emite JSON-line events por stdout.

```
{ "type": "progress", "percentage": 10, "step": "Iniciando conversión" }
{ "type": "progress", "percentage": 100, "step": "Completado" }
{ "type": "completed", "outputFile": "/ruta/output.md" }
```

CLI del script:
```bash
python main.py convert-pdf-job <filePath> [--output-dir <dir>]
```

Lógica interna:
1. Emit `progress 10` — iniciando
2. `MarkItDown().convert(filePath)` — conversión síncrona
3. Escribir `result.text_content` a archivo `.md` en `OUT_PATH`
4. Emit `progress 100` + `completed` con `outputFile`

---

## Paso 3 — Agregar constante de queue en `libs/core`

**Archivo:** `libs/core/src/workers/pdf-processor.worker.ts`

```ts
export const MARKITDOWN_QUEUE = 'markitdown-pdf-to-md';
```

Re-exportar desde `libs/core/src/index.ts`.

---

## Paso 4 — Crear `MarkitdownProcessor` en orchestrator

**Archivo nuevo:** `apps/orchestrator/src/processors/markitdown.processor.ts`

Estructura idéntica a `PdfToMdProcessor`:
- `@Processor(MARKITDOWN_QUEUE)`
- Spawn `markitdown-worker/.venv/bin/python3 markitdown-worker/main.py convert-pdf-job <filePath>`
- Env vars: `MARKITDOWN_WORKER_PATH`, `MARKITDOWN_PYTHON` (fallbacks por convención igual que el existente)
- Mismo parsing de JSON-line events (`progress` → `updateProgress`, `completed` → resolve, `error` → reject)

Registrar en `OrchestratorModule` (o `AppModule` de orchestrator): agregar queue `MARKITDOWN_QUEUE` en `BullModule.registerQueue`.

---

## Paso 5 — Crear CLI command `convert-pdf-markitdown`

**Archivo nuevo:** `apps/cli/src/commands/convert-pdf-markitdown.command.ts`

Patrón idéntico a `ConvertPdfCommand`:

```ts
@Command({
  name: 'convert-pdf-markitdown',
  description: 'Convierte un PDF a Markdown usando MarkItDown',
  arguments: '<pdfPath>',
})
export class ConvertPdfMarkitdownCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(MARKITDOWN_QUEUE) private readonly markitdownQueue: Queue,
  ) { ... }

  async run(passedParam: string[]): Promise<void> {
    // mismo patrón: enqueue → QueueEvents → renderBar → completed/failed
  }
}
```

Registrar en `CliModule`: agregar al array de `providers` y `BullModule.registerQueue(MARKITDOWN_QUEUE)`.

---

## Paso 6 — Variables de entorno

Agregar a `.env.example` (si existe) o documentar en CLAUDE.md:

```
MARKITDOWN_WORKER_PATH=../markitdown-worker/main.py
MARKITDOWN_PYTHON=../markitdown-worker/.venv/bin/python3
```

---

## Verificación

```bash
npx ts-node -r tsconfig-paths/register apps/cli/src/main.ts convert-pdf-markitdown ./sample.pdf
```

Resultado esperado: archivo `.md` en `OUT_PATH/` con contenido convertido por MarkItDown, progress bar en terminal.

---

## Fuera de alcance (Objetivo 1)

- Integración con pipeline de orchestrator existente (no reemplaza `pdf-to-md` aún)
- OCR con LLM (`markitdown-ocr` plugin)
- Azure Document Intelligence
- Manejo de otros formatos (Word, Excel, etc.)
