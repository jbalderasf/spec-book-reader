import { Module } from '@nestjs/common';
import { AgentTraceService } from './agent-trace.service';

@Module({
  providers: [AgentTraceService],
  exports: [AgentTraceService],
})
export class AgentTraceModule {}
