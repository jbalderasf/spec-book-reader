import { Module } from '@nestjs/common';
import { ProcessMonitorService } from './process-monitor.service';

@Module({
  providers: [ProcessMonitorService],
  exports: [ProcessMonitorService],
})
export class ProcessMonitorModule {}
