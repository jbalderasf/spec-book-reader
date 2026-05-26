import { Injectable } from '@nestjs/common';
import { ProcessMonitorProvider } from './process-monitor.provider';
import { ProcessState } from './process-monitor.types';

@Injectable()
export class ProcessMonitorService {
  constructor(private readonly provider: ProcessMonitorProvider) {}

  getAll(clientId?: string): Promise<ProcessState[]> {
    return this.provider.getAll(clientId);
  }

  getById(processId: string): Promise<ProcessState | null> {
    return this.provider.getById(processId);
  }

  save(state: ProcessState): Promise<void> {
    return this.provider.save(state);
  }

  update(processId: string, patch: Partial<ProcessState>): Promise<ProcessState> {
    return this.provider.update(processId, patch);
  }

  delete(processId: string): Promise<void> {
    return this.provider.delete(processId);
  }
}
