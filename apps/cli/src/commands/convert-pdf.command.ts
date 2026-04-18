import { Command, CommandRunner, Option } from 'nest-commander';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import chalk from 'chalk';
import { QueueEvents } from 'bullmq';
import { ORCHESTRATOR_QUEUE, StateJobPayload } from 'sbr/core';
import { ConfigService } from '@nestjs/config';

@Command({
  name: 'convert-pdf',
  description: 'Convierte un PDF a texto',
  arguments: '<pdfPath>',
})
export class ConvertPdfCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    @InjectQueue(ORCHESTRATOR_QUEUE) private readonly orchestratorQueue: Queue,
  ) {
    super();
  }
  async run(passedParam: string[]): Promise<void> {
    const pdfPath = passedParam[0];

    const queueEvents = new QueueEvents(ORCHESTRATOR_QUEUE, {
      connection: {
        host: this.configService.get<string>('REDIS_HOST', 'localhost'),
        port: this.configService.get<number>('REDIS_PORT', 6379),
      },
    });

    queueEvents.on('progress', ({ jobId, data }) => {
      console.log(`Job ${jobId} reportó progreso: ${data}%`);
    });

    queueEvents.on('completed', ({ jobId }) => {
      console.log(`Job ${jobId} finalizado con éxito.`);
    });

    //Inicar el worker
    const payload: StateJobPayload = {
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      channel: 'cli',
      channelId: '123e4567-e89b-12d3-a456-426614174000',
      data: {
        pdfPath,
      },
    };

    this.executeTask(payload);

    // Mantener el CLI escuchando
    await new Promise(() => {});
  }

  private executeTask(payload: StateJobPayload) {
    this.orchestratorQueue.add(ORCHESTRATOR_QUEUE, payload);
  }
}
