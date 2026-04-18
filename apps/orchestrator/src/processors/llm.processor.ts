import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { LLM_QUEUE, StateJobPayload } from 'sbr/core';

@Processor(LLM_QUEUE)
export class LlmProcessor extends WorkerHost {
  private readonly logger = new Logger(LlmProcessor.name);

  async process(_job: Job<StateJobPayload>): Promise<any> {
    this.logger.log('LLM extraction not yet implemented');
    return {};
  }
}
