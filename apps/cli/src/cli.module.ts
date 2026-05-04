import { Module } from '@nestjs/common';
import { TaskCommand } from './commands/task.command';
import { ConvertPdfCommand } from './commands/convert-pdf.command';
import { ConvertPdfMarkitdownCommand } from './commands/convert-pdf-markitdown.command';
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
import { BullModule } from '@nestjs/bullmq';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE, MARKITDOWN_QUEUE } from 'sbr/core';
import { ProcessMonitorModule } from 'sbr/process-monitor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
          password: config.get<string>('REDIS_PASSWORD'),
        },
      }),
    }),
    BullModule.registerQueue({ name: ORCHESTRATOR_QUEUE }),
    BullModule.registerQueue({ name: PDF_TO_MD_QUEUE }),
    BullModule.registerQueue({ name: LLM_QUEUE }),
    BullModule.registerQueue({ name: MARKITDOWN_QUEUE }),
    ProcessMonitorModule,
  ],
  controllers: [],
  providers: [
    TaskCommand,
    ConvertPdfCommand,
    ConvertPdfMarkitdownCommand,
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
  ],
})
export class CliModule {}
