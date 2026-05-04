import { Module } from '@nestjs/common';
import { ConfigService, ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE, MARKITDOWN_QUEUE } from 'sbr/core';
import { DataExtractionModule } from 'sbr/data-extraction';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { OrchestratorProcessor } from './processors/orchestrator.processor';
import { PdfToMdProcessor } from './processors/pdf-to-md.processor';
import { LlmProcessor } from './processors/llm.processor';
import { MarkitdownProcessor } from './processors/markitdown.processor';

const subQueueOptions = {
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 200,
  },
};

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
          host: config.get<string>('REDIS_HOST', '192.168.1.33'),
          port: config.get<number>('REDIS_PORT', 6379),
        },
      }),
    }),
    BullModule.registerQueue({
      name: ORCHESTRATOR_QUEUE,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    }),
    BullModule.registerQueue({ name: PDF_TO_MD_QUEUE, ...subQueueOptions }),
    BullModule.registerQueue({ name: LLM_QUEUE, ...subQueueOptions }),
    BullModule.registerQueue({ name: MARKITDOWN_QUEUE, ...subQueueOptions }),
    DataExtractionModule,
    ProcessMonitorModule,
  ],
  controllers: [],
  providers: [OrchestratorProcessor, PdfToMdProcessor, LlmProcessor, MarkitdownProcessor],
})
export class OrchestratorModule {}
