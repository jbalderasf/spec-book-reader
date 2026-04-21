import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ProcessMonitorService } from './process-monitor.service';
import { ProcessMonitorProvider } from './process-monitor.provider';
import { LocalFileProvider } from './providers/local-file.provider';

@Module({
  imports: [ConfigModule],
  providers: [
    { provide: ProcessMonitorProvider, useClass: LocalFileProvider },
    ProcessMonitorService,
  ],
  exports: [ProcessMonitorService],
})
export class ProcessMonitorModule {}
