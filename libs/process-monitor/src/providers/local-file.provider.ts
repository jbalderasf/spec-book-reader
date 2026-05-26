import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { ProcessMonitorProvider } from '../process-monitor.provider';
import { ProcessState } from '../process-monitor.types';

const DEFAULT_CLIENT = '__default';

@Injectable()
export class LocalFileProvider extends ProcessMonitorProvider {
  constructor(private readonly configService: ConfigService) {
    super();
  }

  private outBase(): string {
    return path.resolve(
      process.cwd(),
      this.configService.get<string>('OUT_PATH', 'out'),
    );
  }

  private stateFile(processId: string, clientId: string): string {
    return path.join(this.outBase(), clientId, processId, 'process', 'state.json');
  }

  async getAll(clientId?: string): Promise<ProcessState[]> {
    const base = this.outBase();
    if (!fs.existsSync(base)) return [];

    const clientDirs = clientId
      ? [clientId]
      : fs.readdirSync(base, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name);

    const results: ProcessState[] = [];

    for (const client of clientDirs) {
      const clientPath = path.join(base, client);
      if (!fs.existsSync(clientPath)) continue;
      const entries = fs.readdirSync(clientPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const file = path.join(clientPath, entry.name, 'process', 'state.json');
        if (!fs.existsSync(file)) continue;
        try {
          results.push(JSON.parse(fs.readFileSync(file, 'utf-8')) as ProcessState);
        } catch {
          // skip corrupt state files
        }
      }
    }

    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getById(processId: string): Promise<ProcessState | null> {
    const base = this.outBase();
    if (!fs.existsSync(base)) return null;

    const clientDirs = fs.readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);

    for (const client of clientDirs) {
      const file = path.join(base, client, processId, 'process', 'state.json');
      if (!fs.existsSync(file)) continue;
      try {
        return JSON.parse(fs.readFileSync(file, 'utf-8')) as ProcessState;
      } catch {
        return null;
      }
    }

    return null;
  }

  async save(state: ProcessState): Promise<void> {
    const clientId = state.clientId ?? DEFAULT_CLIENT;
    const file = this.stateFile(state.processId, clientId);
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
    const existing = await this.getById(processId);
    if (!existing) return;
    const clientId = existing.clientId ?? DEFAULT_CLIENT;
    const file = this.stateFile(processId, clientId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}
