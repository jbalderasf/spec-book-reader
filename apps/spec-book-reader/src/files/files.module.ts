import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { randomUUID } from 'crypto';
import { mkdirSync } from 'fs';
import { ORCHESTRATOR_QUEUE } from 'sbr/core';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { FilesGateway } from './files.gateway';
import { FilesBridgeService } from './files.bridge.service';

@Module({
  imports: [
    ProcessMonitorModule,
    BullModule.registerQueue({ name: ORCHESTRATOR_QUEUE }),
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const dest = config.get<string>('UPLOADS_PATH', 'uploads');
        mkdirSync(dest, { recursive: true });
        return {
          storage: diskStorage({
            destination: dest,
            filename: (_req, _file, cb) => cb(null, `${randomUUID()}.pdf`),
          }),
        };
      },
    }),
  ],
  controllers: [FilesController],
  providers: [FilesService, FilesGateway, FilesBridgeService],
})
export class FilesModule {}
