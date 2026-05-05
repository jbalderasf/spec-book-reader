import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { randomUUID } from 'crypto';
import { mkdirSync } from 'fs';
import { ORCHESTRATOR_QUEUE, PDF_TO_MD_QUEUE, LLM_QUEUE, MARKITDOWN_QUEUE } from 'sbr/core';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { ProcessesGateway } from './processes.gateway';
import { ProcessesBridgeService } from './processes.bridge';
import { ProcessesService } from './processes.service';
import { ProcessesController } from './processes.controller';

@Module({
  imports: [
    ProcessMonitorModule,
    BullModule.registerQueue(
      { name: ORCHESTRATOR_QUEUE },
      { name: PDF_TO_MD_QUEUE },
      { name: LLM_QUEUE },
      { name: MARKITDOWN_QUEUE },
    ),
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const dest = config.get<string>('UPLOADS_PATH', 'uploads');
        mkdirSync(dest, { recursive: true });
        return {
          storage: diskStorage({
            destination: dest,
            filename: (_req, file, cb) =>
              cb(null, `${randomUUID()}-${file.originalname}`),
          }),
        };
      },
    }),
  ],
  providers: [ProcessesGateway, ProcessesBridgeService, ProcessesService],
  controllers: [ProcessesController],
})
export class ProcessesModule {}
