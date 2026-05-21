# Plan de Migración: Redis/BullMQ → RabbitMQ

**Fecha:** 2026-05-20  
**Motivo:** Windows Server 2019 sin soporte Redis/Docker  
**Vs alternativa Azure Storage Queue:** RabbitMQ es push-based — sin polling, sin Table Storage, sin capa de abstracción nueva. Migración ~70% más simple.

---

## 1. Por qué RabbitMQ es mejor fit que Azure Storage Queue

| Aspecto | Azure Storage Queue | RabbitMQ |
|---|---|---|
| Instalación Windows Server 2019 | Requiere Azure (cloud) | Installer nativo `.exe`, sin Docker |
| Modelo de entrega | Pull (polling) | Push (consumer recibe automático) |
| Pub/sub de eventos (progreso) | ❌ Necesita Table Storage + polling | ✅ Topic exchange nativo |
| Reemplaza `QueueEvents` | Polling + infra nueva | Exchange de eventos directo |
| `waitUntilFinished()` | Polling loop | AMQP RPC pattern |
| Código nuevo requerido | ~600 líneas (abstraction layer) | ~80 líneas (config + helpers) |
| Costo | Azure Storage Account | Gratis, self-hosted |
| Latencia de progreso | 1s (polling interval) | Sub-100ms (push) |

**RabbitMQ es el broker más cercano a BullMQ** — ambos son message brokers push-based. Azure Storage Queue es solo una cola de almacenamiento básica.

---

## 2. Instalación en Windows Server 2019

RabbitMQ corre como **Windows Service** — no requiere Docker ni Redis.

```powershell
# 1. Instalar Erlang/OTP (prerrequisito de RabbitMQ)
# Descargar: https://www.erlang.org/downloads  (otp_win64_26.x.exe)
# Instalar con defaults

# 2. Instalar RabbitMQ Server
# Descargar: https://www.rabbitmq.com/install-windows.html  (rabbitmq-server-3.13.x.exe)
# Instalar con defaults — se registra como Windows Service automáticamente

# 3. Habilitar Management UI (opcional pero útil)
rabbitmq-plugins enable rabbitmq_management
# UI disponible en: http://localhost:15672  (guest/guest por default)

# 4. Verificar que el servicio está corriendo
Get-Service RabbitMQ
```

**Nueva variable de entorno** — reemplaza las 3 variables de Redis:
```env
# .env
RABBITMQ_URL=amqp://guest:guest@localhost:5672
# o con usuario dedicado:
RABBITMQ_URL=amqp://sbr_user:password@localhost:5672
```

---

## 3. Topología RabbitMQ

```
Work queues (equivalen a las colas BullMQ):
  orchestrator
  pdf-to-md
  markitdown-pdf-to-md
  llm

Topic exchange para eventos de progreso/completado/fallido:
  Exchange: "job-events"  (type: topic)
  Routing keys:
    {jobId}.progress    ← workers publican aquí
    {jobId}.completed   ← workers publican aquí
    {jobId}.failed      ← workers publican aquí

Dead-letter exchange para reintentos:
  Exchange: "dlx"  (type: direct)
  Colas DLQ: orchestrator-dlq, pdf-to-md-dlq, llm-dlq, markitdown-pdf-to-md-dlq
```

---

## 4. Paquete NestJS: `@golevelup/nestjs-rabbitmq`

Es el estándar de facto para RabbitMQ en NestJS. API declarativa con decoradores, muy similar a `@nestjs/bullmq`.

```bash
npm install @golevelup/nestjs-rabbitmq amqplib
npm install -D @types/amqplib
npm uninstall bullmq @nestjs/bullmq
```

---

## 5. Comparación directa de código: BullMQ → RabbitMQ

### 5.1 Configuración del módulo

**Antes (BullMQ):**
```typescript
BullModule.forRootAsync({
  useFactory: (config: ConfigService) => ({
    connection: { host: config.get('REDIS_HOST'), port: config.get('REDIS_PORT') },
  }),
  inject: [ConfigService],
}),
BullModule.registerQueue({ name: ORCHESTRATOR_QUEUE }),
BullModule.registerQueue({ name: PDF_TO_MD_QUEUE }),
// ...
```

**Después (RabbitMQ):**
```typescript
RabbitMQModule.forRootAsync(RabbitMQModule, {
  useFactory: (config: ConfigService) => ({
    uri: config.get<string>('RABBITMQ_URL', 'amqp://localhost:5672'),
    exchanges: [
      { name: 'job-events', type: 'topic' },
      { name: 'dlx', type: 'direct' },
    ],
    queues: [
      { name: ORCHESTRATOR_QUEUE, options: { durable: true, deadLetterExchange: 'dlx' } },
      { name: PDF_TO_MD_QUEUE,    options: { durable: true, deadLetterExchange: 'dlx' } },
      { name: MARKITDOWN_QUEUE,   options: { durable: true, deadLetterExchange: 'dlx' } },
      { name: LLM_QUEUE,          options: { durable: true, deadLetterExchange: 'dlx' } },
    ],
    prefetchCount: 1,  // equivale a concurrency: 1 por worker
    connectionInitOptions: { wait: true, timeout: 20_000 },
  }),
  inject: [ConfigService],
}),
// Sin registerQueue — no se necesita por cola
```

### 5.2 Processors (consumers)

**Antes (BullMQ):**
```typescript
@Processor(ORCHESTRATOR_QUEUE)
export class OrchestratorProcessor extends WorkerHost {
  async process(job: Job<StateJobPayload>): Promise<any> {
    // job.id, job.data, job.updateProgress()
  }
}
```

**Después (RabbitMQ):**
```typescript
@Injectable()
export class OrchestratorProcessor {
  @RabbitSubscribe({
    exchange: '',                   // default exchange (enrutamiento directo por queue name)
    routingKey: ORCHESTRATOR_QUEUE,
    queue: ORCHESTRATOR_QUEUE,
    queueOptions: { durable: true },
    errorHandler: nackErrorHandler, // reencola en DLX tras fallos
  })
  async process(
    payload: StateJobPayload,
    amqpMsg: ConsumeMessage,        // contiene correlationId = jobId
  ): Promise<void> {
    const jobId = amqpMsg.properties.correlationId;
    // lógica igual — payload.data, payload.sessionId, etc.
  }
}
// Ya no extends WorkerHost — decorator hace todo
```

**LLM Processor** (con lockDuration equivalente):
```typescript
@Injectable()
export class LlmProcessor {
  @RabbitSubscribe({
    exchange: '',
    routingKey: LLM_QUEUE,
    queue: LLM_QUEUE,
    queueOptions: { durable: true },
    // Sin lockDuration — prefetchCount:1 ya garantiza que no haya doble procesamiento
    // Para jobs muy largos, configurar consumer timeout en RabbitMQ broker:
    // rabbitmq-admin set_policy consumer-timeout ".*" '{"consumer-timeout":300000}'
  })
  async process(payload: StateJobPayload, amqpMsg: ConsumeMessage): Promise<void> {
    const jobId = amqpMsg.properties.correlationId;
    await this.dataExtractionService.extract(
      payload.data.outputDir,
      payload.data.sourceFile ?? '',
      (percentage, message) => {
        this.publishProgress(jobId, { percentage, step: message });
      },
      payload.data.pageRanges,
    );
    await this.publishCompleted(jobId, result);
  }
}
```

### 5.3 Productores (queue.add → amqpConnection.publish)

**Antes (BullMQ):**
```typescript
@InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchQueue: Queue

await this.orchQueue.add(ORCHESTRATOR_QUEUE, payload);
```

**Después (RabbitMQ):**
```typescript
constructor(private readonly amqpConnection: AmqpConnection) {}

const jobId = randomUUID();
await this.amqpConnection.publish(
  '',                   // default exchange
  ORCHESTRATOR_QUEUE,   // routing key = queue name
  payload,
  {
    correlationId: jobId,        // jobId viaja en las propiedades AMQP
    persistent: true,            // equivale a durable job
    contentType: 'application/json',
  },
);
return { id: jobId };
```

### 5.4 Progreso (`job.updateProgress` → publish a exchange)

**Helper compartido** — agregar a `libs/core/src/`:
```typescript
// libs/core/src/rabbitmq/job-events.helper.ts

export class JobEventsHelper {
  constructor(private readonly amqpConnection: AmqpConnection) {}

  async publishProgress(jobId: string, data: { percentage: number; step: string }): Promise<void> {
    await this.amqpConnection.publish('job-events', `${jobId}.progress`, data);
  }

  async publishCompleted(jobId: string, result: unknown): Promise<void> {
    await this.amqpConnection.publish('job-events', `${jobId}.completed`, { result });
  }

  async publishFailed(jobId: string, reason: string): Promise<void> {
    await this.amqpConnection.publish('job-events', `${jobId}.failed`, { reason });
  }
}
```

**Uso en processors:**
```typescript
// Antes (BullMQ):
await job.updateProgress({ percentage: 50, step: 'Extrayendo...' });

// Después (RabbitMQ):
await this.jobEvents.publishProgress(jobId, { percentage: 50, step: 'Extrayendo...' });
```

### 5.5 `runStep` + `waitUntilFinished` (el más complejo)

Este método en `OrchestratorProcessor` es el corazón del pipeline — encola un child job y espera su resultado.

**Antes (BullMQ):**
```typescript
private async runStep(parentJob, queue, payload, stepLabel, onChildJobCreated) {
  const queueEvents = new QueueEvents(queue.name, { connection });
  const childJob = await queue.add(queue.name, payload);

  queueEvents.on('progress', ({ jobId, data }) => {
    if (jobId !== childJob.id) return;
    parentJob.updateProgress({ ...data, step: stepLabel });
  });

  return await childJob.waitUntilFinished(queueEvents);  // bloquea hasta completar
}
```

**Después (RabbitMQ):** patrón RPC via `amqpConnection.request()`

`@golevelup/nestjs-rabbitmq` incluye `AmqpConnection.request()` — crea cola temporal, envía mensaje con `replyTo`, espera respuesta. Equivale exactamente a `waitUntilFinished`.

```typescript
private async runStep(
  parentJobId: string,
  queueName: string,
  payload: StateJobPayload,
  stepLabel: string,
  onChildJobCreated?: (childJobId: string) => Promise<void>,
): Promise<any> {
  const childJobId = randomUUID();

  if (onChildJobCreated) {
    await onChildJobCreated(childJobId).catch(() => {});
  }

  // Suscribir a progreso del child ANTES de encolar
  const progressUnsub = this.amqpConnection.managedChannel.addSetup(async (channel) => {
    const q = await channel.assertQueue('', { exclusive: true, autoDelete: true });
    await channel.bindQueue(q.queue, 'job-events', `${childJobId}.progress`);
    await channel.consume(q.queue, (msg) => {
      if (!msg) return;
      const data = JSON.parse(msg.content.toString());
      this.jobEvents.publishProgress(parentJobId, { ...data, step: stepLabel });
      channel.ack(msg);
    });
  });

  // Encolar child job + esperar resultado (RPC)
  const result = await this.amqpConnection.request<any>({
    exchange: '',
    routingKey: queueName,
    payload,
    headers: { correlationId: childJobId },
    timeout: 3_600_000,  // 1h
  });

  return result;
}
```

> **Nota:** `amqpConnection.request()` crea internamente una cola exclusiva con `replyTo` y `correlationId`, espera la respuesta y resuelve la Promise. El worker debe publicar a `msg.properties.replyTo` al terminar (ver §5.6).

### 5.6 Workers: publicar resultado de vuelta (para RPC)

Los workers necesitan responder al `replyTo` cuando terminan:

```typescript
@RabbitSubscribe({
  exchange: '',
  routingKey: PDF_TO_MD_QUEUE,
  queue: PDF_TO_MD_QUEUE,
  queueOptions: { durable: true },
})
async process(payload: StateJobPayload, amqpMsg: ConsumeMessage): Promise<any> {
  const jobId = amqpMsg.properties.correlationId ?? randomUUID();
  const replyTo = amqpMsg.properties.replyTo;

  try {
    // ... lógica existente, publicar progreso ...
    const result = await this.doWork(payload, jobId);

    await this.jobEvents.publishCompleted(jobId, result);

    // Responder al orchestrator (RPC reply)
    if (replyTo) {
      await this.amqpConnection.channel.sendToQueue(
        replyTo,
        Buffer.from(JSON.stringify(result)),
        { correlationId: amqpMsg.properties.correlationId },
      );
    }
    return result;
  } catch (err) {
    await this.jobEvents.publishFailed(jobId, err.message);
    throw err;  // @golevelup nackErrorHandler lo manda a DLX
  }
}
```

### 5.7 QueueEvents → suscripción a exchange (bridge WebSocket)

**Antes (BullMQ):**
```typescript
this.queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });
this.queueEvents.on('progress', async ({ jobId, data }) => { ... });
this.queueEvents.on('completed', async ({ jobId }) => { ... });
```

**Después (RabbitMQ):** el bridge se suscribe al exchange `job-events` con wildcard `*.progress` para recibir todos los eventos de progreso.

```typescript
// processes.bridge.ts — reemplazar onModuleInit()

@RabbitSubscribe({
  exchange: 'job-events',
  routingKey: '*.progress',     // todos los jobs
  queue: 'sbr-progress-bridge', // cola durable para el bridge
  queueOptions: { durable: true },
})
async handleProgress(data: { percentage: number; step: string }, amqpMsg: ConsumeMessage): Promise<void> {
  const jobId = amqpMsg.fields.routingKey.split('.')[0];
  const processId = await this.resolveProcessId(jobId);
  if (!processId) return;
  this.gateway.broadcast('process:progress', { processId, ...data });
  this.processMonitor.update(processId, { lastProgress: data }).catch(() => {});
}

@RabbitSubscribe({
  exchange: 'job-events',
  routingKey: '*.completed',
  queue: 'sbr-completed-bridge',
  queueOptions: { durable: true },
})
async handleCompleted(_: unknown, amqpMsg: ConsumeMessage): Promise<void> {
  const jobId = amqpMsg.fields.routingKey.split('.')[0];
  const processId = await this.resolveProcessId(jobId);
  if (!processId) return;
  this.gateway.broadcast('process:status', { processId, status: 'completed' });
}
```

### 5.8 CLI: progress bars

**Antes (BullMQ):**
```typescript
const queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, { connection });
const job = await this.orchestratorQueue.add(ORCHESTRATOR_QUEUE, payload);
queueEvents.on('progress', ({ jobId, data }) => { renderStep(...) });
queueEvents.on('completed', ({ jobId, returnvalue }) => { resolve() });
```

**Después (RabbitMQ):**
```typescript
const jobId = randomUUID();
await this.amqpConnection.publish('', ORCHESTRATOR_QUEUE, payload, {
  correlationId: jobId, persistent: true,
});

// Cola exclusiva para este jobId
const channel = await this.amqpConnection.channel;
const replyQ = await channel.assertQueue('', { exclusive: true, autoDelete: true });
await channel.bindQueue(replyQ.queue, 'job-events', `${jobId}.progress`);
await channel.bindQueue(replyQ.queue, 'job-events', `${jobId}.completed`);
await channel.bindQueue(replyQ.queue, 'job-events', `${jobId}.failed`);

await new Promise<void>((resolve, reject) => {
  channel.consume(replyQ.queue, (msg) => {
    if (!msg) return;
    const routingKey = msg.fields.routingKey;
    const data = JSON.parse(msg.content.toString());
    channel.ack(msg);

    if (routingKey.endsWith('.progress')) {
      renderStep(data.step, data.percentage);
    } else if (routingKey.endsWith('.completed')) {
      resolve();
    } else if (routingKey.endsWith('.failed')) {
      reject(new Error(data.reason));
    }
  });
});
```

---

## 6. Archivos a modificar

| Archivo | Cambio | Complejidad |
|---|---|---|
| `apps/*/src/*.module.ts` (×3) | Swap `BullModule` → `RabbitMQModule` | Baja |
| `apps/orchestrator/src/processors/orchestrator.processor.ts` | Reemplazar `runStep` con RPC pattern | Media |
| `apps/orchestrator/src/processors/llm.processor.ts` | Swap decorator + agregar replyTo | Baja |
| `apps/orchestrator/src/processors/pdf-to-md.processor.ts` | Swap decorator + agregar replyTo | Baja |
| `apps/orchestrator/src/processors/markitdown.processor.ts` | Swap decorator + agregar replyTo | Baja |
| `apps/spec-book-reader/src/processes/processes.service.ts` | `orchQueue.add()` → `amqpConnection.publish()` | Baja |
| `apps/spec-book-reader/src/files/files.service.ts` | Ídem | Baja |
| `apps/spec-book-reader/src/processes/processes.bridge.ts` | `QueueEvents` → `@RabbitSubscribe` | Baja |
| `apps/spec-book-reader/src/files/files.bridge.service.ts` | Ídem | Baja |
| `apps/cli/src/commands/read-specbook.command.ts` | QueueEvents → cola exclusiva CLI | Media |
| `apps/cli/src/commands/convert-pdf.command.ts` | Ídem | Media |
| `apps/cli/src/commands/process.command.ts` | Cancelación: marcar en processMonitor | Baja |
| `apps/cli/src/commands/jobs.command.ts` | Listar vía processMonitor / RabbitMQ API | Baja |
| `.env` | Quitar REDIS_*, agregar RABBITMQ_URL | Trivial |
| `package.json` | Swap deps | Trivial |

**Archivo nuevo:** `libs/core/src/rabbitmq/job-events.helper.ts` (~40 líneas)  
**Sin capa de abstracción nueva** — `@golevelup/nestjs-rabbitmq` maneja todo.

---

## 7. Retry y dead-letter

BullMQ tenía `attempts: 3, backoff: exponential 2000ms`. RabbitMQ lo maneja con Dead Letter Exchange:

```typescript
// En la definición de colas (RabbitMQModule config):
{
  name: ORCHESTRATOR_QUEUE,
  options: {
    durable: true,
    deadLetterExchange: 'dlx',
    deadLetterRoutingKey: `${ORCHESTRATOR_QUEUE}-dlq`,
    // Opcional: x-max-delivery-count para limitar reintentos
    arguments: { 'x-max-delivery-count': 3 },
  },
}
```

`nackErrorHandler` de `@golevelup/nestjs-rabbitmq` hace `nack(false)` automáticamente cuando un subscriber lanza error — el mensaje va al DLX.

Para backoff exponencial: usar `x-message-ttl` en colas intermedias (delay queues pattern), o simplemente dejar que el DLX actúe como cola de fallos a revisar manualmente.

---

## 8. Cancelación de jobs

RabbitMQ no permite cancelar mensajes en proceso (igual que Azure Storage Queue). Misma estrategia cooperativa:

1. `process.command.ts` → marca `status: 'cancel-requested'` en `ProcessMonitorService`
2. Processors consultan esta flag al inicio de cada paso
3. Si `cancel-requested`: lanzar error controlado → DLX

---

## 9. Variables de entorno — cambios

```diff
- REDIS_HOST=192.168.1.33
- REDIS_PORT=6379
- REDIS_PASSWORD=

+ RABBITMQ_URL=amqp://sbr_user:password@localhost:5672
```

---

## 10. Plan de fases

### Fase 1 — Setup RabbitMQ en servidor (½ día)
- [ ] Instalar Erlang OTP en Windows Server 2019
- [ ] Instalar RabbitMQ Server
- [ ] Crear usuario dedicado (no usar `guest`)
- [ ] Habilitar Management Plugin
- [ ] Verificar conectividad desde máquina de dev

### Fase 2 — Infraestructura NestJS (½ día)
- [ ] `npm install @golevelup/nestjs-rabbitmq amqplib`
- [ ] `npm install -D @types/amqplib`
- [ ] Implementar `JobEventsHelper` en `libs/core/`
- [ ] Actualizar exports de `libs/core/src/index.ts`
- [ ] Agregar `RABBITMQ_URL` a `.env`

### Fase 3 — Migrar Orchestrator (1 día)
- [ ] `orchestrator.module.ts` → `RabbitMQModule`
- [ ] Los 4 processors: swap decoradores + replyTo logic
- [ ] `orchestrator.processor.ts`: reemplazar `runStep` con RPC pattern
- [ ] Smoke test: encolar job manualmente via RabbitMQ Management UI

### Fase 4 — Migrar spec-book-reader (½ día)
- [ ] `app.module.ts` → `RabbitMQModule`
- [ ] `processes.service.ts` + `files.service.ts`: swap `queue.add()`
- [ ] `processes.bridge.ts` + `files.bridge.service.ts`: `@RabbitSubscribe`
- [ ] Test WebSocket: progreso llega al frontend

### Fase 5 — Migrar CLI (½ día)
- [ ] `cli.module.ts` → `RabbitMQModule`
- [ ] `read-specbook.command.ts` + `convert-pdf.command.ts`: cola exclusiva + eventos
- [ ] `process.command.ts` + `jobs.command.ts`: cancelación y listado
- [ ] Test completo: `npx ts-node ... read-specbook <pdf>` muestra barras de progreso

### Fase 6 — Limpieza (½ día)
- [ ] `npm uninstall bullmq @nestjs/bullmq`
- [ ] Eliminar variables REDIS_* de `.env`
- [ ] `npm run build` sin errores
- [ ] `npm run test` sin errores

**Total estimado: 3-4 días** (vs 7 días del plan Azure Storage Queue)

---

## 11. Comparativa final de los tres enfoques

| Criterio | Redis (actual) | Azure Storage Queue | **RabbitMQ** |
|---|---|---|---|
| Instala en Win Server 2019 | ❌ | ✅ (cloud) | ✅ (installer nativo) |
| Requiere internet/cloud | No | Sí | No |
| Días de migración | — | ~7 | ~3-4 |
| Código nuevo | — | ~600 líneas | ~40 líneas |
| Latencia de progreso | <1ms | ~1s (polling) | <100ms |
| Archivos modificados | — | 17 + nuevos | 17 (solo cambios) |
| Modelo de entrega | Push | Pull (polling) | Push |
| Costo operativo | 0 | ~$0-5/mes | 0 |
| Curva de aprendizaje | — | Alta (nuevo modelo) | Baja (similar a BullMQ) |
