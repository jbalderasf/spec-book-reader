---
name: rabbitmq-migration
description: Migration from Redis/BullMQ to RabbitMQ completed — package versions, topology, and breaking patterns
metadata:
  type: project
---

Redis/BullMQ fully replaced with `@golevelup/nestjs-rabbitmq@9.0.2` + `amqplib@2.x`.

**Why:** Windows Server 2019 target has no Redis/Docker support. RabbitMQ installs as native .exe Windows Service.

**Topology:**
- Work queues: `orchestrator`, `pdf-to-md`, `markitdown-pdf-to-md`, `llm` (durable, DLX-backed)
- Topic exchange `job-events` for progress/completed/failed events — routing key `{jobId}.{event}`
- DLX exchange `dlx` (direct) for dead-lettered messages

**Key patterns:**
- `RabbitMQModule.forRootAsync({ useFactory... })` — v9 takes single arg (no module ref)
- `import type { ConsumeMessage }` — required with isolatedModules + emitDecoratorMetadata
- `orchestratorJobId` = `correlationId` set at publish time (randomUUID before publish)
- `runStep` in orchestrator: creates exclusive reply + progress queues via `managedChannel`, publishes child job with `replyTo`, resolves Promise when reply arrives
- Workers publish to `replyTo` via `amqpConnection.publish('', replyTo, result)` (default exchange routes by queue name)
- Pause/cancel: cooperative via processMonitor status flag (no message cancellation in RabbitMQ)
- Bridge services use `@RabbitSubscribe` — two separate queues per event type for processes vs files
- `jobs.command.ts`: simplified to processMonitor-based listing; queue-level ops redirect to Management UI

**How to apply:** When touching queue/event code, always use these patterns. Never import `bullmq` or `@nestjs/bullmq`.
