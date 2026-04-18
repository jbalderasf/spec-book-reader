import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  ORCHESTRATOR_QUEUE,
  StateJobPayload,
} from 'sbr/core';

@Processor(ORCHESTRATOR_QUEUE)
export class DlqProcessor extends WorkerHost {
  private readonly logger = new Logger(DlqProcessor.name);

  async process(job: Job<StateJobPayload>): Promise<void> {
    // TODO: extend with alerting (Slack, email, PagerDuty) when observability layer is in place.
    // The job is intentionally kept in BullMQ's completed state here so it can be
    // inspected and manually replayed via the Bull dashboard or CLI.
  }
}
