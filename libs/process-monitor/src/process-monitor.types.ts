export type ProcessStatus = 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
export type ProcessStep = 'pdf-to-md' | 'llm';

export interface ProcessState {
  processId: string;
  orchestratorJobId: string;
  status: ProcessStatus;
  currentStep: ProcessStep | null;
  currentJobId: string | null;
  currentQueue: string | null;
  pdfUrl?: string;
  outputDir?: string;
  sessionId: string;
  channel: string;
  channelId: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
  lastProgress?: { step: string; percentage: number };
}
