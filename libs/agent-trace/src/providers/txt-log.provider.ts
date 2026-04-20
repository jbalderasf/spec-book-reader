import { Injectable } from '@nestjs/common';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TraceProvider, TraceRunData, TraceRunRecord, TraceStepData } from './trace-provider.interface';

interface RunBuffer {
  record: TraceRunRecord;
  logPath: string;
  steps: TraceStepData[];
}

@Injectable()
export class TxtLogProvider extends TraceProvider {
  private readonly runs = new Map<string, RunBuffer>();

  async openRun(data: TraceRunData, logPath?: string): Promise<TraceRunRecord> {
    const id = randomUUID();
    const startTime = new Date();
    const resolvedPath = logPath ?? path.join(process.cwd(), 'logs', `agent-trace-${id}.log`);

    const record: TraceRunRecord = { id, ...data, startTime };
    this.runs.set(id, { record, logPath: resolvedPath, steps: [] });

    const lines = [
      '=== RUN START ===',
      `Run ID:  ${id}`,
      `Agent:   ${data.agentId}`,
      ...(data.userId ? [`User:    ${data.userId}`] : []),
      ...(data.threadId ? [`Thread:  ${data.threadId}`] : []),
      `Started: ${startTime.toISOString()}`,
      '',
    ];

    await this.append(resolvedPath, lines.join('\n'));
    return record;
  }

  async saveStep(step: TraceStepData): Promise<void> {
    const buf = this.runs.get(step.runId);
    if (!buf) return;
    buf.steps.push(step);

    const lines = [
      '--- STEP ---',
      `Node:    ${step.nodeName}`,
      `Model:   ${step.modelName}`,
      `Tokens:  in=${step.inputTokens} out=${step.outputTokens}`,
      `Latency: ${step.latencyMs}ms`,
      '',
    ];

    await this.append(buf.logPath, lines.join('\n'));
  }

  async closeRun(runId: string): Promise<TraceRunRecord> {
    const buf = this.runs.get(runId);
    if (!buf) throw new Error(`TraceRun ${runId} not found`);

    const endTime = new Date();
    const totalIn = buf.steps.reduce((s, x) => s + x.inputTokens, 0);
    const totalOut = buf.steps.reduce((s, x) => s + x.outputTokens, 0);

    const byModel = new Map<string, { input: number; output: number }>();
    for (const s of buf.steps) {
      const m = byModel.get(s.modelName) ?? { input: 0, output: 0 };
      byModel.set(s.modelName, { input: m.input + s.inputTokens, output: m.output + s.outputTokens });
    }

    const modelLines = [...byModel.entries()]
      .map(([m, t]) => `  ${m}: in=${t.input} out=${t.output}`)
      .join('\n');

    const lines = [
      '=== RUN END ===',
      `Ended:        ${endTime.toISOString()}`,
      `Total steps:  ${buf.steps.length}`,
      `Total tokens: in=${totalIn} out=${totalOut}`,
      ...(modelLines ? ['By model:', modelLines] : []),
      '',
    ];

    await this.append(buf.logPath, lines.join('\n'));
    this.runs.delete(runId);

    return { ...buf.record, endTime };
  }

  private async append(logPath: string, text: string): Promise<void> {
    await fs.mkdir(path.dirname(logPath), { recursive: true });
    await fs.appendFile(logPath, text + '\n', 'utf8');
  }
}
