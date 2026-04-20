import { Injectable, Inject } from '@nestjs/common';
import { TraceProvider, TraceRunRecord, TRACE_PROVIDER } from '../providers/trace-provider.interface';
import { AgentTraceCallback } from './agent-trace.callback';

export interface TracedRunContext {
  agentId: string;
  userId?: string;
  threadId?: string;
  logPath?: string;
}

export interface InvokableGraph<TInput = Record<string, unknown>, TOutput = unknown> {
  invoke(input: TInput, config?: Record<string, unknown>): Promise<TOutput>;
}

@Injectable()
export class AgentTraceCallbackFactory {
  constructor(
    @Inject(TRACE_PROVIDER) private readonly traceProvider: TraceProvider,
  ) {}

  async invoke<TInput = Record<string, unknown>, TOutput = unknown>(
    graph: InvokableGraph<TInput, TOutput>,
    input: TInput,
    graphConfig: Record<string, unknown>,
    runContext: TracedRunContext,
  ): Promise<TOutput> {
    const { run, callback } = await this.openRun(runContext);
    try {
      return await graph.invoke(input, {
        ...graphConfig,
        callbacks: [callback],
      });
    } finally {
      await this.traceProvider.closeRun(run.id);
    }
  }

  async openRun(params: TracedRunContext): Promise<{ run: TraceRunRecord; callback: AgentTraceCallback }> {
    const run = await this.traceProvider.openRun(
      { agentId: params.agentId, userId: params.userId, threadId: params.threadId },
      params.logPath,
    );
    return { run, callback: new AgentTraceCallback(run.id, this.traceProvider) };
  }

  async closeRun(runId: string): Promise<TraceRunRecord> {
    return this.traceProvider.closeRun(runId);
  }
}
