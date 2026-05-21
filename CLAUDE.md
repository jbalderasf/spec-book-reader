# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development
npm run start:dev          # Main HTTP server (watch mode)
npm run start:orchestrator # Orchestrator queue processor (watch mode)

# Build
npm run build              # Compile all apps

# CLI (run commands directly)
npx ts-node -r tsconfig-paths/register apps/cli/src/main.ts read-specbook <path>
npx ts-node -r tsconfig-paths/register apps/cli/src/main.ts convert-pdf <path>

# Code quality
npm run lint               # ESLint with auto-fix
npm run format             # Prettier

# Testing
npm run test               # Unit tests
npm run test:watch         # Watch mode
npm run test:cov           # Coverage
npm run test:e2e           # E2E tests
```

## Architecture

NestJS monorepo (`nest-cli.json`) with three apps, one shared library, and Python workers:

```
apps/spec-book-reader/        # HTTP server (port 3000) — minimal, currently a shell
apps/cli/                     # nest-commander CLI — user entry point for PDF jobs
apps/orchestrator/            # RabbitMQ queue processor microservice (port 4100)
libs/core/                    # Shared queue constants, worker names, payload types
workers/markitdown-worker/    # Python subprocess — PDF→Markdown via MarkItDown
```

### Python Workers Setup

```bash
cd workers/markitdown-worker
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

### Job Pipeline

```
CLI command
  → enqueue job → ORCHESTRATOR_QUEUE (Redis/BullMQ)
       → OrchestratorProcessor (apps/orchestrator/src/processors/)
            → enqueue child job → PDF_TO_MD_QUEUE
                 → PdfToMdProcessor
                      → spawn Python subprocess (pdf-to-md-parser)
                      → parse JSON-line events, emit progress back up
            → enqueue child job → LLM_QUEUE (stub, not yet implemented)
```

Progress flows back via BullMQ `QueueEvents`; CLI renders real-time progress bars by subscribing to job events.

### Key conventions

- Queue names and worker identifiers live in `libs/core/src/` — always source from there, never hardcode strings in processors.
- `StateJobPayload` (in `libs/core/src/state.queue.ts`) is the shared job payload type.
- Import alias `sbr/core` maps to `libs/core/src/index.ts` (configured in `tsconfig.json` paths and Jest `moduleNameMapper`).
- Orchestrator spawns child jobs and awaits them; it does not do work itself. Each queue has exactly one processor class.
- Python worker communication is via JSON-line stdout — one JSON object per line representing a progress event.

### Environment

Redis connection is required. Configure via `.env`:
```
REDIS_HOST=localhost
REDIS_PORT=6379
ORCHESTRATOR_PORT=4100
```
