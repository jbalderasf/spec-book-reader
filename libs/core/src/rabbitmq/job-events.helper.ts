import { Injectable } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';

@Injectable()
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
