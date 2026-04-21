# Plan: Web Interface — Backend

## Contexto

`apps/spec-book-reader` es un shell vacío (solo `GET /`, puerto 3000).  
`AppModule` no tiene Redis, BullMQ, ni ProcessMonitor — todo eso vive en `apps/orchestrator`.  
La lógica de pause/resume/cancel ya existe en `apps/cli/src/commands/process.command.ts` — se porta directamente a un servicio NestJS.  
`StateJobPayload.channel` ya tiene el tipo `'web' | 'cli'` — diseñado para esto.

---

## Archivos a crear / modificar

```
apps/spec-book-reader/src/
  main.ts                              MODIFICAR
  app.module.ts                        MODIFICAR
  processes/
    processes.module.ts                CREAR
    processes.service.ts               CREAR
    processes.controller.ts            CREAR
    processes.gateway.ts               CREAR
    processes.bridge.ts                CREAR
    dto/
      launch-process.dto.ts            CREAR
```

---

## Paso 1 — Dependencias

```bash
npm install @nestjs/websockets @nestjs/platform-socket.io socket.io
```

`@nestjs/bullmq`, `bullmq`, `@nestjs/config` ya están en `package.json`. No instalar de nuevo.

---

## Paso 2 — `apps/spec-book-reader/src/main.ts`

**Cambios:** habilitar CORS y adapter Socket.IO.

```typescript
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: '*' });
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
```

> No se necesita `IoAdapter` explícito — `@WebSocketGateway` lo activa automáticamente
> cuando `@nestjs/platform-socket.io` está instalado.

---

## Paso 3 — `apps/spec-book-reader/src/app.module.ts`

**Cambios:** agregar ConfigModule, BullMQ global, ProcessMonitorModule, ProcessesModule.

```typescript
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { ProcessesModule } from './processes/processes.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
        },
      }),
    }),
    ProcessMonitorModule,
    ProcessesModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
```

---

## Paso 4 — `processes/dto/launch-process.dto.ts`

Shape del body de `POST /processes`.

```typescript
export class LaunchProcessDto {
  pdfUrl: string;
}
```

---

## Paso 5 — `processes/processes.gateway.ts`

Recibe conexiones Socket.IO. Expone método `broadcast()` para que el bridge emita eventos.

```typescript
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({ cors: { origin: '*' } })
export class ProcessesGateway {
  @WebSocketServer()
  private readonly server: Server;

  broadcast(event: string, data: unknown): void {
    this.server.emit(event, data);
  }
}
```

**Eventos que emite al cliente:**

| Evento | Payload | Cuándo |
|---|---|---|
| `process:progress` | `{ processId, step, percentage }` | Job reporta progreso |
| `process:status` | `{ processId, status }` | Job completa, falla, cancela |
| `process:created` | `{ processId }` | POST /processes exitoso |

---

## Paso 6 — `processes/processes.bridge.ts`

Suscribe a BullMQ `QueueEvents` del `ORCHESTRATOR_QUEUE` y reenvía al gateway.

**Problema de mapeo:** QueueEvents emite `jobId` (ID interno de BullMQ), pero el cliente
conoce `processId` (nuestro UUID). El bridge resuelve el mapeo leyendo ProcessMonitor.

```typescript
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QueueEvents } from 'bullmq';
import { ORCHESTRATOR_QUEUE } from 'sbr/core';
import { ProcessMonitorService } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';

@Injectable()
export class ProcessesBridgeService implements OnModuleInit, OnModuleDestroy {
  private queueEvents: QueueEvents;

  constructor(
    private readonly config: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
  ) {}

  onModuleInit(): void {
    const connection = {
      host: this.config.get<string>('REDIS_HOST', 'localhost'),
      port: this.config.get<number>('REDIS_PORT', 6379),
    };

    this.queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });

    this.queueEvents.on('progress', async ({ jobId, data }) => {
      const processId = await this.resolveProcessId(jobId);
      if (!processId) return;

      const { percentage, step } = data as { percentage: number; step: string };
      this.gateway.broadcast('process:progress', { processId, step, percentage });
    });

    this.queueEvents.on('completed', async ({ jobId }) => {
      const processId = await this.resolveProcessId(jobId);
      if (!processId) return;
      this.gateway.broadcast('process:status', { processId, status: 'completed' });
    });

    this.queueEvents.on('failed', async ({ jobId }) => {
      const processId = await this.resolveProcessId(jobId);
      if (!processId) return;
      this.gateway.broadcast('process:status', { processId, status: 'failed' });
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queueEvents?.close();
  }

  // Busca el proceso cuyo orchestratorJobId coincide con el jobId de BullMQ
  private async resolveProcessId(orchestratorJobId: string): Promise<string | null> {
    const all = await this.processMonitor.getAll();
    return all.find((p) => p.orchestratorJobId === orchestratorJobId)?.processId ?? null;
  }
}
```

---

## Paso 7 — `processes/processes.service.ts`

Toda la lógica de negocio. Porta directamente el código de
`apps/cli/src/commands/process.command.ts`.

```typescript
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import {
  ORCHESTRATOR_QUEUE,
  PDF_TO_MD_QUEUE,
  LLM_QUEUE,
  StateJobPayload,
} from 'sbr/core';
import { ProcessMonitorService, ProcessState } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';
import { LaunchProcessDto } from './dto/launch-process.dto';

@Injectable()
export class ProcessesService {
  constructor(
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
    @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfQueue: Queue,
    @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
  ) {}

  // ── Launch ────────────────────────────────────────────────────────────────

  async launch(dto: LaunchProcessDto): Promise<{ processId: string }> {
    const processId = randomUUID();
    const sessionId = randomUUID();

    const payload: StateJobPayload = {
      sessionId,
      channel: 'web',
      channelId: processId,
      data: { pdfUrl: dto.pdfUrl, overrideJobId: processId },
    };

    const job = await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);

    // Guarda estado inicial — el OrchestratorProcessor lo sobreescribirá
    // con save() cuando empiece a procesar (comportamiento existente)
    await this.processMonitor.save({
      processId,
      orchestratorJobId: job.id!,
      status: 'running',
      currentStep: null,
      currentJobId: null,
      currentQueue: null,
      pdfUrl: dto.pdfUrl,
      sessionId,
      channel: 'web',
      channelId: processId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    this.gateway.broadcast('process:created', { processId });
    return { processId };
  }

  // ── Read ──────────────────────────────────────────────────────────────────

  async findAll(): Promise<ProcessState[]> {
    return this.processMonitor.getAll();
  }

  async findOne(processId: string): Promise<ProcessState> {
    const state = await this.processMonitor.getById(processId);
    if (!state) throw new NotFoundException(`Proceso "${processId}" no encontrado`);
    return state;
  }

  // ── Pause ─────────────────────────────────────────────────────────────────
  // Lógica idéntica a ProcessPauseCommand en apps/cli

  async pause(processId: string): Promise<ProcessState> {
    const state = await this.findOne(processId);

    if (state.status !== 'running') {
      throw new BadRequestException(
        `No se puede pausar: estado actual es "${state.status}"`,
      );
    }

    if (state.currentJobId && state.currentQueue) {
      await this.cancelBullMqJob(this.resolveQueue(state.currentQueue), state.currentJobId);
    }

    if (state.orchestratorJobId) {
      await this.cancelBullMqJob(this.orchQueue, state.orchestratorJobId);
    }

    return this.processMonitor.update(processId, {
      status: 'paused',
      currentJobId: null,
      currentQueue: null,
    });
  }

  // ── Resume ────────────────────────────────────────────────────────────────
  // Lógica idéntica a ProcessResumeCommand en apps/cli

  async resume(processId: string): Promise<ProcessState> {
    const state = await this.findOne(processId);

    if (state.status !== 'paused') {
      throw new BadRequestException(
        `No se puede reanudar: estado actual es "${state.status}"`,
      );
    }

    // Si outputDir existe, pdf-to-md ya terminó — reanudar desde LLM
    // Si no, reiniciar desde pdf-to-md con el mismo processId
    let jobData: Record<string, any>;

    if (state.outputDir) {
      jobData = { resumeJobId: processId };
    } else {
      if (!state.pdfUrl) {
        throw new BadRequestException('No hay pdfUrl guardado para reanudar');
      }
      jobData = { pdfUrl: state.pdfUrl, overrideJobId: processId };
    }

    const payload: StateJobPayload = {
      sessionId: state.sessionId,
      channel: state.channel as 'web' | 'cli',
      channelId: state.channelId,
      data: jobData,
    };

    const job = await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);

    return this.processMonitor.update(processId, {
      status: 'running',
      orchestratorJobId: job.id!,
    });
  }

  // ── Cancel ────────────────────────────────────────────────────────────────
  // Lógica idéntica a ProcessCancelCommand en apps/cli

  async cancel(processId: string): Promise<ProcessState> {
    const state = await this.findOne(processId);

    if (state.status === 'cancelled') {
      return state;
    }

    if (state.currentJobId && state.currentQueue) {
      await this.cancelBullMqJob(this.resolveQueue(state.currentQueue), state.currentJobId);
    }

    if (state.orchestratorJobId) {
      await this.cancelBullMqJob(this.orchQueue, state.orchestratorJobId);
    }

    return this.processMonitor.update(processId, {
      status: 'cancelled',
      currentJobId: null,
      currentQueue: null,
    });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private resolveQueue(queueName: string): Queue {
    const map: Record<string, Queue> = {
      [ORCHESTRATOR_QUEUE]: this.orchQueue,
      [PDF_TO_MD_QUEUE]: this.pdfQueue,
      [LLM_QUEUE]: this.llmQueue,
    };
    return map[queueName] ?? this.orchQueue;
  }

  private async cancelBullMqJob(queue: Queue, jobId: string): Promise<void> {
    const job = await queue.getJob(jobId);
    if (!job) return;
    try {
      await job.remove();
    } catch {
      await (job as any).remove({ force: true });
    }
  }
}
```

---

## Paso 8 — `processes/processes.controller.ts`

```typescript
import {
  Controller, Get, Post, Patch, Delete,
  Param, Body, HttpCode,
} from '@nestjs/common';
import { ProcessesService } from './processes.service';
import { LaunchProcessDto } from './dto/launch-process.dto';

@Controller('processes')
export class ProcessesController {
  constructor(private readonly processesService: ProcessesService) {}

  @Post()
  launch(@Body() dto: LaunchProcessDto) {
    return this.processesService.launch(dto);
  }

  @Get()
  findAll() {
    return this.processesService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.processesService.findOne(id);
  }

  @Patch(':id/pause')
  @HttpCode(200)
  pause(@Param('id') id: string) {
    return this.processesService.pause(id);
  }

  @Patch(':id/resume')
  @HttpCode(200)
  resume(@Param('id') id: string) {
    return this.processesService.resume(id);
  }

  @Delete(':id')
  @HttpCode(200)
  cancel(@Param('id') id: string) {
    return this.processesService.cancel(id);
  }
}
```

---

## Paso 9 — `processes/processes.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE } from 'sbr/core';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';
import { ProcessesBridgeService } from './processes.bridge';
import { ProcessesService } from './processes.service';
import { ProcessesController } from './processes.controller';

@Module({
  imports: [
    ProcessMonitorModule,
    BullModule.registerQueue(
      { name: ORCHESTRATOR_QUEUE },
      { name: PDF_TO_MD_QUEUE },
      { name: LLM_QUEUE },
    ),
  ],
  providers: [ProcessesGateway, ProcessesBridgeService, ProcessesService],
  controllers: [ProcessesController],
})
export class ProcessesModule {}
```

---

## Orden de implementación

```
1. npm install @nestjs/websockets @nestjs/platform-socket.io socket.io
2. main.ts  — CORS
3. dto/launch-process.dto.ts
4. processes.gateway.ts
5. processes.bridge.ts
6. processes.service.ts
7. processes.controller.ts
8. processes.module.ts
9. app.module.ts  — importar ProcessesModule, ConfigModule, BullModule
10. npm run start:dev
11. Verificar con curl (ver sección de pruebas abajo)
12. Conectar wscat al WebSocket
```

### Pruebas rápidas con curl

```bash
# Lanzar proceso
curl -X POST http://localhost:3000/processes \
  -H "Content-Type: application/json" \
  -d '{"pdfUrl":"/ruta/al/archivo.pdf"}'

# Listar procesos
curl http://localhost:3000/processes

# Ver proceso específico
curl http://localhost:3000/processes/<processId>

# Pausar
curl -X PATCH http://localhost:3000/processes/<processId>/pause

# Reanudar
curl -X PATCH http://localhost:3000/processes/<processId>/resume

# Cancelar
curl -X DELETE http://localhost:3000/processes/<processId>
```

### Prueba WebSocket con wscat

```bash
npm install -g wscat
wscat -c ws://localhost:3000/socket.io/?EIO=4&transport=websocket
```

---

---

# Instructivo de integración para el Frontend

## Conectar WebSocket

Usar `socket.io-client`. La URL base del backend es `http://localhost:3000`.

```javascript
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000');

socket.on('connect', () => {
  console.log('conectado:', socket.id);
});
```

No hay rooms, no hay autenticación. Todos los eventos se emiten a todos los clientes conectados.

---

## Eventos WebSocket recibidos del servidor

### `process:created`
Emitido inmediatamente después de `POST /processes` exitoso.

```json
{ "processId": "uuid-del-proceso" }
```

### `process:progress`
Emitido durante la ejecución mientras el job reporta avance.

```json
{
  "processId": "uuid-del-proceso",
  "step": "Procesando archivo pdf...",
  "percentage": 42
}
```

`step` tiene dos valores posibles:
- `"Procesando archivo pdf..."` — etapa pdf-to-md
- `"Extrayendo datos..."` — etapa LLM

### `process:status`
Emitido cuando el job cambia a estado terminal.

```json
{
  "processId": "uuid-del-proceso",
  "status": "completed" | "failed"
}
```

> `paused` y `cancelled` **no** se emiten por WebSocket — son resultado de acciones REST
> iniciadas por el usuario. Después de llamar pause/cancel, actualizar el estado local
> directamente con la respuesta del endpoint.

---

## REST API

**Base URL:** `http://localhost:3000`

---

### `POST /processes` — Lanzar proceso

**Body:**
```json
{ "pdfUrl": "/ruta/absoluta/al/archivo.pdf" }
```

**Response `201`:**
```json
{ "processId": "550e8400-e29b-41d4-a716-446655440000" }
```

Guardar `processId` — es el identificador único para todo lo demás.

---

### `GET /processes` — Listar todos los procesos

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

### `GET /processes/:id` — Obtener proceso por ID

**Response `200`:** objeto `ProcessState` (mismo shape que arriba)  
**Response `404`:** proceso no encontrado

---

### `PATCH /processes/:id/pause` — Pausar proceso

Solo funciona si `status === 'running'`. Sin body.

**Response `200`:** `ProcessState` actualizado con `status: 'paused'`  
**Response `400`:** si el proceso no está en ejecución  
**Response `404`:** proceso no encontrado

---

### `PATCH /processes/:id/resume` — Reanudar proceso

Solo funciona si `status === 'paused'`. Sin body.

**Response `200`:** `ProcessState` actualizado con `status: 'running'`  
**Response `400`:** si el proceso no está pausado  
**Response `404`:** proceso no encontrado

---

### `DELETE /processes/:id` — Cancelar proceso

Funciona en cualquier estado excepto `cancelled` (idempotente si ya está cancelado). Sin body.

**Response `200`:** `ProcessState` actualizado con `status: 'cancelled'`  
**Response `404`:** proceso no encontrado

---

## Flujo recomendado en el cliente

```
1. Al montar la app:
   → GET /processes  → cargar lista inicial

2. Al mismo tiempo:
   → socket.on('process:progress')  → actualizar % en la tarjeta correcta
   → socket.on('process:status')    → actualizar status en la tarjeta correcta
   → socket.on('process:created')   → agregar nueva tarjeta (o GET /processes/:id para datos completos)

3. Al hacer submit del formulario:
   → POST /processes  → recibir processId
   → agregar tarjeta optimista en UI con status 'running'
   (process:created llegará también por WS, manejar deduplicación)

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
   running   → mostrar [Pausar] [Cancelar]
   paused    → mostrar [Reanudar] [Cancelar]
   completed → sin botones
   failed    → sin botones (mostrar mensaje de error)
   cancelled → sin botones
```

---

## Manejo de errores REST

Todos los errores retornan este shape:

```json
{
  "statusCode": 400,
  "message": "No se puede pausar: estado actual es \"completed\"",
  "error": "Bad Request"
}
```

Mostrar `message` al usuario en casos `400`. Para `404` mostrar mensaje genérico.
