import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { ProcessMonitorProvider } from '../process-monitor.provider';
import { ProcessState } from '../process-monitor.types';

@Injectable()
export class LocalFileProvider extends ProcessMonitorProvider {
  constructor(private readonly configService: ConfigService) {
    super();
  }

  private stateFile(processId: string): string {
    const outPath = this.configService.get<string>('OUT_PATH', 'out');
    return path.resolve(process.cwd(), outPath, processId, 'process', 'state.json');
  }

  async getAll(): Promise<ProcessState[]> {
    const outPath = this.configService.get<string>('OUT_PATH', 'out');
    const base = path.resolve(process.cwd(), outPath);

    if (!fs.existsSync(base)) return [];

    const entries = fs.readdirSync(base, { withFileTypes: true });
    const results: ProcessState[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = path.join(base, entry.name, 'process', 'state.json');
      if (!fs.existsSync(file)) continue;
      try {
        results.push(JSON.parse(fs.readFileSync(file, 'utf-8')) as ProcessState);
      } catch {
        // skip corrupt state files
      }
    }

    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getById(processId: string): Promise<ProcessState | null> {
    const file = this.stateFile(processId);
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as ProcessState;
    } catch {
      return null;
    }
  }

  async save(state: ProcessState): Promise<void> {
    const file = this.stateFile(state.processId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state, null, 2), 'utf-8');
  }

  async update(processId: string, patch: Partial<ProcessState>): Promise<ProcessState> {
    const existing = await this.getById(processId);
    if (!existing) throw new Error(`Process "${processId}" not found`);
    const updated: ProcessState = {
      ...existing,
      ...patch,
      processId,
      updatedAt: new Date().toISOString(),
    };
    await this.save(updated);
    return updated;
  }

  async delete(processId: string): Promise<void> {
    const file = this.stateFile(processId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}
