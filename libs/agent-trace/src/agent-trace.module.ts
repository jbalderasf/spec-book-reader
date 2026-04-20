import { Module } from '@nestjs/common';
import { TRACE_PROVIDER } from './providers/trace-provider.interface';
import { TxtLogProvider } from './providers/txt-log.provider';
import { AgentTraceCallbackFactory } from './callbacks/agent-trace-callback.factory';

@Module({
  providers: [
    { provide: TRACE_PROVIDER, useClass: TxtLogProvider },
    AgentTraceCallbackFactory,
  ],
  exports: [AgentTraceCallbackFactory],
})
export class AgentTraceModule {}
