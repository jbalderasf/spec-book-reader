import { Module } from '@nestjs/common';
import { TaskCommand } from './commands/task.command';
import { ConvertPdfCommand } from './commands/convert-pdf.command';
import { ReadSpecbookCommand } from './commands/read-specbook.command';
import {
  JobsCommand,
  JobsListCommand,
  JobsPauseCommand,
  JobsResumeCommand,
  JobsCancelCommand,
  JobsDrainCommand,
} from './commands/jobs.command';
import {
  ProcessCommand,
  ProcessListCommand,
  ProcessStatusCommand,
  ProcessPauseCommand,
  ProcessResumeCommand,
  ProcessCancelCommand,
  ProcessDedupCommand,
} from './commands/process.command';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { JobEventsHelper } from 'sbr/core';
import { ProcessMonitorModule } from 'sbr/process-monitor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    RabbitMQModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('RABBITMQ_URL', 'amqp://localhost:5672'),
        exchanges: [
          { name: 'job-events', type: 'topic' },
        ],
        connectionInitOptions: { wait: true, timeout: 20_000 },
      }),
    }),
    ProcessMonitorModule,
  ],
  controllers: [],
  providers: [
    TaskCommand,
    ConvertPdfCommand,
    ReadSpecbookCommand,
    JobsCommand,
    JobsListCommand,
    JobsPauseCommand,
    JobsResumeCommand,
    JobsCancelCommand,
    JobsDrainCommand,
    ProcessCommand,
    ProcessListCommand,
    ProcessStatusCommand,
    ProcessPauseCommand,
    ProcessResumeCommand,
    ProcessCancelCommand,
    ProcessDedupCommand,
    JobEventsHelper,
  ],
})
export class CliModule {}
