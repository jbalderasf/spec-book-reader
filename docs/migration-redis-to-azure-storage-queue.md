# Plan de Migración: Redis/BullMQ → Azure Storage Queue

**Fecha:** 2026-05-20  
**Motivo:** Windows Server 2019 sin soporte para Redis ni Docker  
**Alcance:** Eliminar dependencia de Redis en todos los apps del monorepo

---

## 1. Diagnóstico del estado actual

### Qué usa Redis hoy

BullMQ usa Redis como backend para **dos cosas distintas**:

| Responsabilidad | Mecanismo BullMQ | Redis key type |
|---|---|---|
| Cola de mensajes (jobs pendientes) | `Queue.add()` / `WorkerHost.process()` | List + Sorted Set |
| Pub/sub de eventos (progreso/completado/fallido) | `QueueEvents.on('progress'\|'completed'\|'failed')` | Keyspace notifications |
| Estado del job (progress %, returnvalue) | `job.updateProgress()` / `job.waitUntilFinished()` | Hash |

### Colas activas y sus productores/consumidores

```
ORCHESTRATOR_QUEUE   ('orchestrator')
  Productor:  processes.service.ts, files.service.ts, read-specbook.command.ts
  Consumidor: OrchestratorProcessor (@Processor)
  Eventos:    processes.bridge.ts, files.bridge.service.ts (QueueEvents → WebSocket)

PDF_TO_MD_QUEUE      ('pdf-to-md')
  Productor:  OrchestratorProcessor.runStep(), convert-pdf.command.ts
  Consumidor: PdfToMdProcessor (@Processor)
  Eventos:    OrchestratorProcessor.runStep() (QueueEvents → parentJob.updateProgress)

MARKITDOWN_QUEUE     ('markitdown-pdf-to-md')
  Productor:  OrchestratorProcessor.runStep(), convert-pdf.command.ts
  Consumidor: MarkitdownProcessor (@Processor)
  Eventos:    OrchestratorProcessor.runStep() (QueueEvents → parentJob.updateProgress)

LLM_QUEUE            ('llm')
  Productor:  OrchestratorProcessor.runStep()
  Consumidor: LlmProcessor (@Processor, lockDuration 300s)
  Eventos:    OrchestratorProcessor.runStep() (QueueEvents → parentJob.updateProgress)
```

### Archivos afectados (17 en total)

```
apps/spec-book-reader/src/app.module.ts
apps/spec-book-reader/src/processes/processes.module.ts
apps/spec-book-reader/src/processes/processes.service.ts
apps/spec-book-reader/src/processes/processes.bridge.ts
apps/spec-book-reader/src/files/files.module.ts
apps/spec-book-reader/src/files/files.service.ts
apps/spec-book-reader/src/files/files.bridge.service.ts
apps/orchestrator/src/orchestrator.module.ts
apps/orchestrator/src/processors/orchestrator.processor.ts   ← más complejo
apps/orchestrator/src/processors/llm.processor.ts
apps/orchestrator/src/processors/pdf-to-md.processor.ts
apps/orchestrator/src/processors/markitdown.processor.ts
apps/cli/src/cli.module.ts
apps/cli/src/commands/convert-pdf.command.ts
apps/cli/src/commands/read-specbook.command.ts
apps/cli/src/commands/process.command.ts
apps/cli/src/commands/jobs.command.ts
```

---

## 2. Análisis de brechas: BullMQ vs Azure Storage Queue

Azure Storage Queue es un servicio **FIFO simple**. No tiene pub/sub, no tiene estado de job, no tiene eventos nativos. La migración requiere complementarlo con **Azure Table Storage** para el estado de jobs.

| Feature BullMQ | Azure Storage Queue | Estrategia |
|---|---|---|
| `queue.add(name, payload)` | `QueueServiceClient.sendMessage()` | Directo |
| `@Processor` / `WorkerHost` | Polling (`receiveMessages` + `deleteMessage`) | Implementar `AzureWorkerHost` |
| `job.updateProgress(data)` | ❌ No existe | Escribir en Azure Table Storage |
| `QueueEvents.on('progress')` | ❌ No existe | Polling a Azure Table Storage |
| `childJob.waitUntilFinished()` | ❌ No existe | Polling loop con timeout |
| Retry con backoff | `updateMessage()` (visibility timeout) | Manual exponential backoff |
| `queue.getJob(jobId)` | ❌ No listable por ID | Azure Table Storage |
| `job.remove()` (cancelación) | `deleteMessage()` (solo si visible) | Partial — ver §6 |
| `lockDuration` | visibility timeout | `visibilityTimeout` en `receiveMessages` |
| `removeOnComplete: 100` | TTL configurable (máx 7 días) | Auto-expire en Table Storage |

### Por qué NO usar solo Azure Storage Queue

Azure Storage Queue **no puede** hacer pub/sub de eventos. `processes.bridge.ts` y los comandos CLI dependen de escuchar eventos en tiempo real. Sin un mecanismo adicional, el progreso por WebSocket y las barras de progreso del CLI dejarían de funcionar.

**Solución:** Azure Table Storage actúa como el estado compartido. Los workers escriben progreso ahí; los bridges y CLI leen por polling.

---

## 3. Arquitectura propuesta

### Paquetes nuevos

```bash
npm install @azure/storage-queue @azure/data-tables
npm uninstall bullmq @nestjs/bullmq
# ioredis tampoco es necesario (era dependencia transitiva de BullMQ)
```

### Nueva variable de entorno

```env
# Reemplaza REDIS_HOST / REDIS_PORT / REDIS_PASSWORD
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=...;AccountKey=...;EndpointSuffix=core.windows.net

# Opcionales (tienen defaults)
AZURE_QUEUE_POLL_INTERVAL_MS=1000      # frecuencia de polling workers
AZURE_QUEUE_VISIBILITY_TIMEOUT_LLM=300 # segundos (equiv a lockDuration del LLM processor)
AZURE_QUEUE_VISIBILITY_TIMEOUT=60      # segundos para workers normales
```

### Estructura del nuevo módulo en libs/core

```
libs/core/src/
  azure-queue/
    azure-queue.module.ts          # AzureQueueModule (reemplaza BullModule)
    azure-queue.service.ts         # AzureQueueService: add(), getJobState(), etc.
    azure-job-tracker.ts           # AzureJobTracker: reemplaza QueueEvents
    azure-worker.host.ts           # AzureWorkerHost: base class, reemplaza WorkerHost
    azure-job-state.repository.ts  # CRUD sobre Azure Table Storage
    interfaces/
      job-state.interface.ts       # AzureJobState (estado persistido)
      queue-message.interface.ts   # AzureQueueMessage (envelope del mensaje)
    decorators/
      azure-processor.decorator.ts # @AzureProcessor(QUEUE_NAME)
      inject-queue.decorator.ts    # @InjectAzureQueue(QUEUE_NAME)
  index.ts  ← exportar todo desde aquí
```

### Diagrama de flujo post-migración

```
CLI / HTTP Service
  → AzureQueueService.add(ORCHESTRATOR_QUEUE, payload)
       → Azure Storage Queue: envía mensaje JSON
       → Azure Table Storage: crea registro {jobId, status:'waiting', progress:0}

AzureWorkerHost (polling loop)
  → receiveMessages(ORCHESTRATOR_QUEUE, {visibilityTimeout:60})
       → OrchestratorProcessor.process(job)
            → AzureQueueService.add(PDF_TO_MD_QUEUE, childPayload)
            → AzureJobTracker.waitUntilFinished(childJobId, timeout)
                 → polling Azure Table Storage cada 1s
                 → resuelve cuando status='completed' | 'failed'
            → AzureQueueService.add(LLM_QUEUE, llmPayload)
            → AzureJobTracker.waitUntilFinished(llmJobId, timeout)
  → deleteMessage(messageId, popReceipt) [éxito]
  → updateMessage(messageId, popReceipt, newVisibility) [retry]

PdfToMdProcessor / MarkitdownProcessor / LlmProcessor
  → job.updateProgress(data)
       → Azure Table Storage: actualiza {progress, step, status}

ProcessesBridgeService (WebSocket)
  → AzureJobTracker.onProgress(jobId, cb)
       → polling Azure Table Storage cada 1s
       → cb(data) → gateway.broadcast('process:progress', ...)
```

---

## 4. Diseño detallado de los componentes nuevos

### 4.1 AzureJobState (Table Storage schema)

```typescript
// libs/core/src/azure-queue/interfaces/job-state.interface.ts

export interface AzureJobState {
  partitionKey: string;  // nombre de la cola (ej: 'orchestrator')
  rowKey: string;        // jobId (UUID)
  status: 'waiting' | 'active' | 'completed' | 'failed';
  progress: number;      // 0-100
  progressData: string;  // JSON serializado del objeto de progreso
  returnValue: string;   // JSON serializado del resultado final
  failedReason: string;
  messageId: string;     // para poder hacer deleteMessage
  popReceipt: string;    // para deleteMessage / updateMessage
  createdAt: string;     // ISO 8601
  updatedAt: string;
}
```

**Tabla:** `sbrJobState`  
**Índice natural:** `partitionKey = queueName`, `rowKey = jobId`  
**TTL:** No soportado nativo en Table Storage → limpiar con cron job diario (jobs con `updatedAt` > 7 días)

### 4.2 AzureQueueService

```typescript
// libs/core/src/azure-queue/azure-queue.service.ts

export class AzureQueueService {
  // Envía mensaje a la cola + crea registro en Table Storage
  async add(queueName: string, payload: StateJobPayload): Promise<{ id: string }>;

  // Lee estado del job desde Table Storage
  async getJobState(queueName: string, jobId: string): Promise<AzureJobState | null>;

  // Actualiza progreso en Table Storage (llamado por los processors)
  async updateProgress(queueName: string, jobId: string, data: unknown): Promise<void>;

  // Marca job como completado en Table Storage
  async markCompleted(queueName: string, jobId: string, returnValue: unknown): Promise<void>;

  // Marca job como fallido
  async markFailed(queueName: string, jobId: string, reason: string): Promise<void>;

  // Lista jobs (para jobs.command.ts)
  async listJobs(queueName: string): Promise<AzureJobState[]>;

  // Cancela job si aún está en cola (visible)
  async removeJob(queueName: string, jobId: string): Promise<boolean>;
}
```

### 4.3 AzureWorkerHost (reemplaza WorkerHost de BullMQ)

```typescript
// libs/core/src/azure-queue/azure-worker.host.ts

export abstract class AzureWorkerHost implements OnModuleInit, OnModuleDestroy {
  protected abstract queueName: string;
  protected visibilityTimeoutSeconds = 60;
  protected maxAttempts = 3;

  abstract process(job: AzureJob): Promise<unknown>;

  onModuleInit(): void {
    this.startPolling();  // loop: receiveMessages → process → delete/retry
  }

  private async startPolling(): Promise<void> {
    while (!this.stopped) {
      const messages = await this.receiveMessages(this.queueName, {
        numberOfMessages: 1,
        visibilityTimeout: this.visibilityTimeoutSeconds,
      });

      if (messages.length === 0) {
        await sleep(this.pollIntervalMs);
        continue;
      }

      const msg = messages[0];
      const job = this.deserialize(msg);

      await this.azureQueue.updateJobState(this.queueName, job.id, { status: 'active' });

      try {
        const result = await this.process(job);
        await this.azureQueue.markCompleted(this.queueName, job.id, result);
        await this.deleteMessage(this.queueName, msg.messageId, msg.popReceipt);
      } catch (err) {
        const attempts = job.attemptsMade + 1;
        if (attempts >= this.maxAttempts) {
          await this.azureQueue.markFailed(this.queueName, job.id, err.message);
          await this.deleteMessage(this.queueName, msg.messageId, msg.popReceipt);
        } else {
          // Backoff exponencial: 2^attempts * 2000ms expresado como visibilityTimeout
          const backoffSeconds = Math.pow(2, attempts) * 2;
          await this.updateMessageVisibility(msg.messageId, msg.popReceipt, backoffSeconds);
          await this.azureQueue.updateJobState(this.queueName, job.id, {
            attemptsMade: attempts,
          });
        }
      }
    }
  }
}
```

### 4.4 AzureJobTracker (reemplaza QueueEvents)

```typescript
// libs/core/src/azure-queue/azure-job-tracker.ts

export class AzureJobTracker {
  // Polling hasta que status = completed | failed
  async waitUntilFinished(
    queueName: string,
    jobId: string,
    timeoutMs = 3_600_000,  // 1h default
  ): Promise<unknown>;

  // Registra callback de progreso (polling interno)
  onProgress(
    queueName: string,
    jobId: string,
    cb: (data: unknown) => void,
  ): () => void;  // retorna función para unsubscribe

  // Registra callback de completado/fallido
  onFinished(
    queueName: string,
    jobId: string,
    onComplete: (result: unknown) => void,
    onFailed: (reason: string) => void,
  ): () => void;
}
```

### 4.5 @AzureProcessor decorator

```typescript
// libs/core/src/azure-queue/decorators/azure-processor.decorator.ts

export function AzureProcessor(queueName: string, opts?: { lockDuration?: number }) {
  return function (target: Function) {
    Reflect.defineMetadata(AZURE_PROCESSOR_QUEUE, queueName, target);
    if (opts?.lockDuration) {
      Reflect.defineMetadata(AZURE_PROCESSOR_LOCK, opts.lockDuration / 1000, target);
    }
  };
}
```

### 4.6 AzureQueueModule (reemplaza BullModule)

```typescript
// libs/core/src/azure-queue/azure-queue.module.ts

@Global()
@Module({
  providers: [
    AzureQueueService,
    AzureJobTracker,
    AzureJobStateRepository,
    {
      provide: AZURE_STORAGE_CONNECTION_STRING,
      useFactory: (config: ConfigService) =>
        config.get<string>('AZURE_STORAGE_CONNECTION_STRING'),
      inject: [ConfigService],
    },
  ],
  exports: [AzureQueueService, AzureJobTracker],
})
export class AzureQueueModule {}
```

No se necesita registrar cada cola por separado (a diferencia de `BullModule.registerQueue()`). Azure Storage Queue crea las colas on-demand si no existen.

---

## 5. Plan de migración por fases

### Fase 1 — Infraestructura base (Día 1-2)

**Objetivo:** Tener el módulo Azure funcionando sin tocar los processors.

1. Crear Azure Storage Account (Standard LRS, cualquier región cercana)
2. Crear las 4 colas en Azure Storage Queue:
   - `orchestrator`
   - `pdf-to-md`
   - `markitdown-pdf-to-md`
   - `llm`
3. Crear tabla `sbrJobState` en Azure Table Storage
4. Implementar `libs/core/src/azure-queue/`:
   - `AzureJobStateRepository` (CRUD sobre Table Storage)
   - `AzureQueueService` (add, getJobState, updateProgress, markCompleted, markFailed, listJobs, removeJob)
   - `AzureJobTracker` (waitUntilFinished, onProgress, onFinished con polling)
   - `AzureWorkerHost` (polling loop con retry/backoff)
   - `AzureQueueModule`
5. Exportar todo desde `libs/core/src/index.ts`
6. Agregar `AZURE_STORAGE_CONNECTION_STRING` a `.env`

**Criterio de éxito:** Tests unitarios de `AzureQueueService` y `AzureJobTracker` pasan.

---

### Fase 2 — Migrar Orchestrator app (Día 3-4)

**Archivos:** `apps/orchestrator/src/`

#### orchestrator.module.ts
```diff
- import { BullModule } from '@nestjs/bullmq';
+ import { AzureQueueModule } from 'sbr/core';

  @Module({
    imports: [
-     BullModule.forRootAsync({ ... }),
-     BullModule.registerQueue({ name: ORCHESTRATOR_QUEUE }),
-     BullModule.registerQueue({ name: PDF_TO_MD_QUEUE }),
-     BullModule.registerQueue({ name: LLM_QUEUE }),
-     BullModule.registerQueue({ name: MARKITDOWN_QUEUE }),
+     AzureQueueModule,
    ],
  })
```

#### orchestrator.processor.ts
```diff
- import { Processor, WorkerHost } from '@nestjs/bullmq';
- import { Job, Queue, QueueEvents } from 'bullmq';
- import { InjectQueue } from '@nestjs/bullmq';
+ import { AzureProcessor, AzureWorkerHost, AzureQueueService, AzureJobTracker, AzureJob } from 'sbr/core';

- @Processor(ORCHESTRATOR_QUEUE)
- export class OrchestratorProcessor extends WorkerHost {
+ @AzureProcessor(ORCHESTRATOR_QUEUE)
+ export class OrchestratorProcessor extends AzureWorkerHost {

  constructor(
    private readonly configService: ConfigService,
    private readonly processMonitor: ProcessMonitorService,
-   @InjectQueue(PDF_TO_MD_QUEUE) private readonly pdfToMdQueue: Queue,
-   @InjectQueue(MARKITDOWN_QUEUE) private readonly markitdownQueue: Queue,
-   @InjectQueue(LLM_QUEUE) private readonly llmQueue: Queue,
+   private readonly azureQueue: AzureQueueService,
+   private readonly jobTracker: AzureJobTracker,
  ) { super(); }

- async process(job: Job<StateJobPayload>): Promise<any> {
+ async process(job: AzureJob<StateJobPayload>): Promise<any> {
    // Lógica interna sin cambios — job.data.data sigue siendo igual
  }

  private async runStep(...): Promise<any> {
-   const connection = { host: ..., port: ... };
-   const queueEvents = new QueueEvents(queue.name, { connection });
-   const childJob = await queue.add(queue.name, payload);
+   const childJob = await this.azureQueue.add(queue.name, payload);

-   queueEvents.on('progress', ({ jobId, data }) => {
+   const unsub = this.jobTracker.onProgress(queue.name, childJob.id, (data) => {
      const { percentage } = data as { percentage: number };
      parentJob.updateProgress({ percentage, step: stepLabel });
    });

    try {
-     return await childJob.waitUntilFinished(queueEvents);
+     return await this.jobTracker.waitUntilFinished(queue.name, childJob.id);
    } finally {
-     await queueEvents.close();
+     unsub();
    }
  }
}
```

#### llm.processor.ts, pdf-to-md.processor.ts, markitdown.processor.ts
```diff
- import { Processor, WorkerHost } from '@nestjs/bullmq';
- import { Job } from 'bullmq';
+ import { AzureProcessor, AzureWorkerHost, AzureJob, AzureQueueService } from 'sbr/core';

- @Processor(LLM_QUEUE, { lockDuration: 300_000 })
- export class LlmProcessor extends WorkerHost {
+ @AzureProcessor(LLM_QUEUE, { lockDuration: 300_000 })
+ export class LlmProcessor extends AzureWorkerHost {

- async process(job: Job<StateJobPayload>): Promise<any> {
+ async process(job: AzureJob<StateJobPayload>): Promise<any> {
    // Dentro del método: job.updateProgress() → this.azureQueue.updateProgress()
-   await job.updateProgress({ percentage, step: '...' });
+   await job.updateProgress({ percentage, step: '...' }); // mismo API via AzureJob wrapper
  }
```

> **Nota:** `AzureJob` wrapper implementa `job.updateProgress(data)` internamente llamando a `AzureQueueService.updateProgress()`. Los processors no necesitan cambiar su lógica interna si el wrapper respeta la misma firma.

---

### Fase 3 — Migrar spec-book-reader app (Día 5)

**Archivos:** `apps/spec-book-reader/src/`

#### app.module.ts
```diff
- import { BullModule } from '@nestjs/bullmq';
+ import { AzureQueueModule } from 'sbr/core';

  imports: [
-   BullModule.forRootAsync({ ... }),
+   AzureQueueModule,
  ]
```

#### processes.module.ts, files.module.ts
```diff
- BullModule.registerQueue({ name: ORCHESTRATOR_QUEUE }),
- // (eliminar todos los BullModule.registerQueue)
+ // Sin cambio — AzureQueueModule es @Global(), ya disponible
```

#### processes.service.ts, files.service.ts
```diff
- import { InjectQueue } from '@nestjs/bullmq';
- import { Queue } from 'bullmq';
+ import { AzureQueueService } from 'sbr/core';

  constructor(
-   @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue,
+   private readonly azureQueue: AzureQueueService,
  ) {}

- await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);
+ await this.azureQueue.add(ORCHESTRATOR_QUEUE, payload);
```

#### processes.bridge.ts, files.bridge.service.ts
```diff
- import { QueueEvents } from 'bullmq';
+ import { AzureJobTracker } from 'sbr/core';

  constructor(
-   private readonly config: ConfigService,
+   private readonly jobTracker: AzureJobTracker,
    private readonly processMonitor: ProcessMonitorService,
    private readonly gateway: ProcessesGateway,
  ) {}

  onModuleInit(): void {
-   const connection = { host: ..., port: ... };
-   this.queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });
-   this.queueEvents.on('progress', async ({ jobId, data }) => { ... });
+   // Suscribir a cada proceso activo via polling
+   // ProcessMonitorService ya trackea los jobs activos — iterar sobre ellos
+   this.startProgressBridge();
  }

  private async startProgressBridge(): Promise<void> {
    // Polling: listar procesos running, suscribir onProgress para cada uno
    // AzureJobTracker.onProgress retorna unsubscribe function — guardar para cleanup
  }
```

> **Nota importante:** El bridge de WebSocket requiere el mayor esfuerzo de diseño. La lógica actual asume un único stream de eventos global (`QueueEvents` para toda la cola). Con Azure Table Storage, hay que mantener suscripciones por job activo. Ver §6 para opciones avanzadas.

---

### Fase 4 — Migrar CLI app (Día 6)

**Archivos:** `apps/cli/src/`

#### cli.module.ts
```diff
- BullModule.forRootAsync({ ... }),
- BullModule.registerQueue(...)  // ×4
+ AzureQueueModule,
```

#### read-specbook.command.ts, convert-pdf.command.ts
```diff
- import { InjectQueue } from '@nestjs/bullmq';
- import { Queue, QueueEvents } from 'bullmq';
+ import { AzureQueueService, AzureJobTracker } from 'sbr/core';

  constructor(
-   @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchestratorQueue: Queue,
+   private readonly azureQueue: AzureQueueService,
+   private readonly jobTracker: AzureJobTracker,
  ) { super(); }

  async run(...): Promise<void> {
-   const connection = { host: ..., port: ... };
-   const queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });
-   const job = await this.orchestratorQueue.add(ORCHESTRATOR_QUEUE, payload);
+   const job = await this.azureQueue.add(ORCHESTRATOR_QUEUE, payload);

    await new Promise<void>((resolve, reject) => {
-     queueEvents.on('progress', ({ jobId, data }) => { ... });
-     queueEvents.on('completed', ({ jobId, returnvalue }) => { ... });
-     queueEvents.on('failed', ({ jobId, failedReason }) => { ... });
+     const unsub = this.jobTracker.onFinished(
+       ORCHESTRATOR_QUEUE, job.id,
+       (result) => { /* render completado */ unsub(); resolve(); },
+       (reason) => { /* render error */ unsub(); reject(new Error(reason)); },
+     );
+     this.jobTracker.onProgress(ORCHESTRATOR_QUEUE, job.id, ({ percentage, step }) => {
+       renderStep(step, percentage);
+     });
    });
  }
```

#### process.command.ts, jobs.command.ts
```diff
- @InjectQueue(X) private readonly xQueue: Queue
+ private readonly azureQueue: AzureQueueService

- await queue.getJob(jobId).then(j => j?.remove())
+ await this.azureQueue.removeJob(queueName, jobId)

- await queue.getJobs(['waiting','active','completed','failed'])
+ await this.azureQueue.listJobs(queueName)
```

---

### Fase 5 — Limpieza y validación (Día 7)

1. Eliminar `bullmq` y `@nestjs/bullmq` de `package.json`
2. Eliminar `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` de `.env` y `.env.example`
3. Eliminar referencias a Redis en todos los módulos
4. Ejecutar `npm run lint` y `npm run build`
5. Pruebas de integración end-to-end (ver §7)

---

## 6. Consideraciones especiales

### 6.1 Cancelación de jobs en vuelo

Azure Storage Queue solo permite eliminar mensajes que están **visibles** (no están siendo procesados). Si el worker ya tomó el mensaje (invisible durante el `visibilityTimeout`), la cancelación no es posible directamente.

**Estrategia:** Marcar en Table Storage `status: 'cancel-requested'`. El worker revisa este flag al inicio de cada paso y aborta limpiamente. Funciona igual que la cancelación cooperativa de BullMQ.

```typescript
// En AzureWorkerHost.process():
const state = await this.azureQueue.getJobState(this.queueName, job.id);
if (state?.status === 'cancel-requested') {
  await this.azureQueue.markFailed(this.queueName, job.id, 'Cancelled by user');
  return;
}
```

### 6.2 WebSocket bridge — suscripción por job activo

El `ProcessesBridgeService` actual escucha eventos de toda la cola. Con Azure Table Storage hay que cambiar el modelo:

**Opción A (recomendada):** Al recibir una nueva conexión WebSocket, suscribir al job activo de ese usuario via `AzureJobTracker.onProgress()`. `ProcessMonitorService` ya tiene el `orchestratorJobId` por proceso — úsalo como clave.

**Opción B:** Polling global en el bridge: cada 1s, leer todos los procesos en estado `running` desde `ProcessMonitorService`, y emitir diffs por WebSocket. Más simple pero menos eficiente.

### 6.3 Latencia de polling

BullMQ usa pub/sub de Redis (sub-milisegundo). Azure Table Storage polling añade latencia igual al intervalo de polling (default 1s). Para las barras de progreso del CLI y WebSocket, **1s es aceptable**. Si se requiere menor latencia, bajar a 500ms.

### 6.4 Tamaño de mensajes

Azure Storage Queue tiene límite de **64KB por mensaje**. `StateJobPayload` actualmente incluye metadatos pequeños + paths de archivo (no el contenido). No debería ser problema. Verificar si algún payload incluye contenido de archivo directamente.

### 6.5 LlmProcessor — lockDuration de 300s

BullMQ usa `lockDuration` para extender el lock del job durante procesamiento largo. El equivalente en Azure Storage Queue es configurar `visibilityTimeout` del mensaje al recibir. `AzureWorkerHost` ya contempla `visibilityTimeoutSeconds` configurable por processor vía `@AzureProcessor(LLM_QUEUE, { lockDuration: 300_000 })`.

Para jobs más largos que el timeout configurado, `AzureWorkerHost` debe renovar la visibilidad periódicamente durante el proceso:

```typescript
// Renovar visibilidad cada (visibilityTimeout/2) segundos durante process()
const renewInterval = setInterval(async () => {
  await this.updateMessageVisibility(msg.messageId, msg.popReceipt, this.visibilityTimeoutSeconds);
}, (this.visibilityTimeoutSeconds / 2) * 1000);
// Cancelar renewInterval en finally {}
```

### 6.6 Reintentos y backoff

BullMQ configurado con `attempts: 3`, `backoff: { type: 'exponential', delay: 2000 }`.

Equivalente con Azure Storage Queue: tras fallo, llamar `updateMessage()` con nuevo `visibilityTimeout`:
- Intento 1: visibilidad = 2s  
- Intento 2: visibilidad = 4s  
- Intento 3: visibilidad = 8s  
- Intento 4+: mover a cola dead-letter (`{queueName}-dlq`) y eliminar original

Crear las colas DLQ al inicializar: `orchestrator-dlq`, `pdf-to-md-dlq`, etc.

---

## 7. Plan de pruebas

### 7.1 Tests unitarios (nuevos)

```
libs/core/src/azure-queue/__tests__/
  azure-queue.service.spec.ts      # mock QueueServiceClient y TableClient
  azure-job-tracker.spec.ts        # verificar polling, waitUntilFinished, timeouts
  azure-worker.host.spec.ts        # verificar polling loop, retry, backoff
```

### 7.2 Tests de integración

Requisitos: Azure Storage Account real o [Azurite](https://github.com/Azure/Azurite) (emulador local para Windows, sin Docker — es un paquete npm).

```bash
npm install -D azurite
# En .env.test:
# AZURE_STORAGE_CONNECTION_STRING=UseDevelopmentStorage=true
npx azurite --silent --location ./azurite-data  # emulador local
```

Casos a probar:
- [ ] `AzureQueueService.add()` crea mensaje en cola + registro en Table Storage
- [ ] `AzureWorkerHost` procesa mensaje y lo elimina al completar
- [ ] `AzureWorkerHost` reintenta con backoff tras fallo
- [ ] `AzureJobTracker.waitUntilFinished()` resuelve al completar
- [ ] `AzureJobTracker.onProgress()` dispara callback con datos correctos
- [ ] Cancelación via `cancel-requested` aborta el worker

### 7.3 Tests end-to-end

```bash
# Arrancar Azurite
npx azurite --silent --location ./azurite-data

# Arrancar orchestrator
npm run start:orchestrator

# Prueba completa via CLI
npx ts-node -r tsconfig-paths/register apps/cli/src/main.ts read-specbook <pdf-path>

# Verificar:
# - Barra de progreso aparece en terminal
# - Job aparece en Table Storage (Azure Storage Explorer)
# - Resultado final se muestra al completar
```

---

## 8. Recursos Azure a crear

| Recurso | Tipo | SKU recomendado |
|---|---|---|
| Storage Account | Azure Storage | Standard LRS |
| Colas | Azure Storage Queue (dentro del SA) | — |
| Tabla de estado | Azure Table Storage (dentro del SA) | — |

**Costo estimado:** ~$0.04 USD/millón de operaciones. Para uso interno con < 1M ops/mes → costo casi cero.

**Crear colas y tabla** (Azure CLI):
```bash
az storage queue create --name orchestrator --account-name <SA_NAME>
az storage queue create --name pdf-to-md --account-name <SA_NAME>
az storage queue create --name markitdown-pdf-to-md --account-name <SA_NAME>
az storage queue create --name llm --account-name <SA_NAME>
# Dead-letter queues
az storage queue create --name orchestrator-dlq --account-name <SA_NAME>
az storage queue create --name pdf-to-md-dlq --account-name <SA_NAME>
az storage queue create --name markitdown-pdf-to-md-dlq --account-name <SA_NAME>
az storage queue create --name llm-dlq --account-name <SA_NAME>
# Tabla de estado
az storage table create --name sbrJobState --account-name <SA_NAME>
```

---

## 9. Rollback

Si la migración falla antes de completarse:

1. Restaurar `bullmq` y `@nestjs/bullmq` en `package.json`
2. Restaurar `REDIS_HOST` / `REDIS_PORT` en `.env`
3. `git revert` de los commits de migración

El módulo `AzureQueueModule` puede coexistir con `BullModule` temporalmente durante la transición — son independientes.

---

## 10. Checklist de migración

### Fase 1 — Infraestructura
- [ ] Azure Storage Account creado
- [ ] 4 colas + 4 colas DLQ creadas
- [ ] Tabla `sbrJobState` creada
- [ ] `@azure/storage-queue` y `@azure/data-tables` instalados
- [ ] `AzureJobStateRepository` implementado y testeado
- [ ] `AzureQueueService` implementado y testeado
- [ ] `AzureJobTracker` implementado y testeado
- [ ] `AzureWorkerHost` implementado y testeado
- [ ] `AzureQueueModule` creado y exportado desde `sbr/core`

### Fase 2 — Orchestrator
- [ ] `orchestrator.module.ts` migrado
- [ ] `OrchestratorProcessor` migrado (runStep crítico)
- [ ] `LlmProcessor` migrado
- [ ] `PdfToMdProcessor` migrado
- [ ] `MarkitdownProcessor` migrado
- [ ] Tests de procesadores pasan

### Fase 3 — spec-book-reader
- [ ] `app.module.ts` migrado
- [ ] `processes.service.ts` migrado
- [ ] `files.service.ts` migrado
- [ ] `processes.bridge.ts` migrado (WebSocket)
- [ ] `files.bridge.service.ts` migrado (WebSocket)
- [ ] WebSocket broadcasting funciona

### Fase 4 — CLI
- [ ] `cli.module.ts` migrado
- [ ] `read-specbook.command.ts` migrado
- [ ] `convert-pdf.command.ts` migrado
- [ ] `process.command.ts` migrado (cancelación)
- [ ] `jobs.command.ts` migrado (listado)
- [ ] Barras de progreso funcionan en terminal

### Fase 5 — Limpieza
- [ ] `bullmq` y `@nestjs/bullmq` eliminados de `package.json`
- [ ] Variables REDIS_* eliminadas de `.env`
- [ ] `npm run build` sin errores
- [ ] `npm run test` sin errores
- [ ] E2E completo exitoso

---

## Apéndice — Alternativa: Azure Service Bus

Si el equipo tiene acceso a Azure Service Bus (Standard tier ~$10/mes), es preferible a Azure Storage Queue para este caso de uso:

| Feature | Azure Storage Queue | Azure Service Bus |
|---|---|---|
| Tamaño mensaje | 64 KB | 256 KB (Standard) / 100 MB (Premium) |
| Dead-letter queue | Manual | Nativa |
| Retry con backoff | Manual | Nativa |
| Sesiones (ordered) | No | Sí |
| Topics/Subscriptions | No | Sí (reemplazaría QueueEvents) |
| Costo | ~$0 | ~$10/mes (Standard) |

Con Azure Service Bus Topics, `processes.bridge.ts` podría suscribirse a un topic en lugar de hacer polling, recuperando el modelo push de BullMQ. Considerar si el presupuesto lo permite.
