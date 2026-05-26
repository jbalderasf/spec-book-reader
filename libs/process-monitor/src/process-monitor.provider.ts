import { ProcessState } from './process-monitor.types';

export abstract class ProcessMonitorProvider {
  abstract getAll(clientId?: string): Promise<ProcessState[]>;
  abstract getById(processId: string): Promise<ProcessState | null>;
  abstract save(state: ProcessState): Promise<void>;
  abstract update(processId: string, patch: Partial<ProcessState>): Promise<ProcessState>;
  abstract delete(processId: string): Promise<void>;
}
