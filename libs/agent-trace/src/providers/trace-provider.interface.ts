export const TRACE_PROVIDER = 'TRACE_PROVIDER';

export interface TraceRunData {
  agentId: string;
  userId?: string;
  threadId?: string;
}

export interface TraceRunRecord extends TraceRunData {
  id: string;
  startTime: Date;
  endTime?: Date;
}

export interface TraceStepData {
  runId: string;
  nodeName: string;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  inputText?: unknown;
  outputText?: unknown;
}

export abstract class TraceProvider {
  abstract openRun(data: TraceRunData, logPath?: string): Promise<TraceRunRecord>;
  abstract saveStep(step: TraceStepData): Promise<void>;
  abstract closeRun(runId: string): Promise<TraceRunRecord>;
}
