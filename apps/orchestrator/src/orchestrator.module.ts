import { Module } from '@nestjs/common';
import { ConfigService, ConfigModule } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import {
  ORCHESTRATOR_QUEUE,
  PDF_TO_MD_QUEUE,
  LLM_QUEUE,
  MARKITDOWN_QUEUE,
  JobEventsHelper,
} from 'sbr/core';
import { DataExtractionModule } from 'sbr/data-extraction';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { OrchestratorProcessor } from './processors/orchestrator.processor';
import { PdfToMdProcessor } from './processors/pdf-to-md.processor';
import { LlmProcessor } from './processors/llm.processor';
import { MarkitdownProcessor } from './processors/markitdown.processor';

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
          { name: 'dlx', type: 'direct' },
        ],
        queues: [
          {
            name: ORCHESTRATOR_QUEUE,
            options: {
              durable: true,
              deadLetterExchange: 'dlx',
              deadLetterRoutingKey: `${ORCHESTRATOR_QUEUE}-dlq`,
              arguments: { 'x-max-delivery-count': 3 },
            },
          },
          {
            name: PDF_TO_MD_QUEUE,
            options: {
              durable: true,
              deadLetterExchange: 'dlx',
              deadLetterRoutingKey: `${PDF_TO_MD_QUEUE}-dlq`,
              arguments: { 'x-max-delivery-count': 3 },
            },
          },
          {
            name: MARKITDOWN_QUEUE,
            options: {
              durable: true,
              deadLetterExchange: 'dlx',
              deadLetterRoutingKey: `${MARKITDOWN_QUEUE}-dlq`,
              arguments: { 'x-max-delivery-count': 3 },
            },
          },
          {
            name: LLM_QUEUE,
            options: {
              durable: true,
              deadLetterExchange: 'dlx',
              deadLetterRoutingKey: `${LLM_QUEUE}-dlq`,
              arguments: { 'x-max-delivery-count': 3 },
            },
          },
        ],
        prefetchCount: 1,
        connectionInitOptions: { wait: true, timeout: 20_000 },
      }),
    }),
    DataExtractionModule,
    ProcessMonitorModule,
  ],
  controllers: [],
  providers: [
    OrchestratorProcessor,
    PdfToMdProcessor,
    LlmProcessor,
    MarkitdownProcessor,
    JobEventsHelper,
  ],
})
export class OrchestratorModule {}
