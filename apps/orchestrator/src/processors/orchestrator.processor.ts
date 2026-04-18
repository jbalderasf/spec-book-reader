import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ORCHESTRATOR_QUEUE, StateJobPayload } from 'sbr/core';
import { spawn } from 'child_process';
import * as path from 'path';

@Processor(ORCHESTRATOR_QUEUE)
export class OrchestratorProcessor extends WorkerHost {
  private readonly logger = new Logger(OrchestratorProcessor.name);

  async process(job: Job<StateJobPayload>): Promise<any> {
    const { pdfPath } = job.data.data as { pdfPath: string };

    const scriptPath =
      process.env.PDF_PARSER_PATH ??
      path.resolve(process.cwd(), '..', 'pdf-to-md-parser', 'main.py');

    const pythonBin =
      process.env.PDF_PARSER_PYTHON ??
      path.resolve(path.dirname(scriptPath), '.venv', 'bin', 'python3');

    return new Promise((resolve, reject) => {
      const proc = spawn(pythonBin, [scriptPath, 'convert-pdf-job', pdfPath]);

      let buffer = '';
      let settled = false;

      const settle = (fn: () => void) => {
        if (!settled) {
          settled = true;
          fn();
        }
      };

      proc.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const event = JSON.parse(line) as {
              type: string;
              percentage?: number;
              step?: string;
              message?: string;
              outputDir?: string;
              totalPages?: number;
              jobId?: string;
            };

            if (event.type === 'progress') {
              job
                .updateProgress({ percentage: event.percentage, step: event.step })
                .catch((e: Error) => this.logger.warn(`updateProgress failed: ${e.message}`));
            } else if (event.type === 'completed') {
              settle(() => resolve(event));
            } else if (event.type === 'error') {
              settle(() => reject(new Error(event.message)));
            }
          } catch {
            this.logger.warn(`Non-JSON stdout: ${line}`);
          }
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        this.logger.error(`[python] ${chunk.toString().trim()}`);
      });

      proc.on('close', (code) => {
        settle(() => {
          if (code !== 0) {
            reject(new Error(`Python process exited with code ${code}`));
          }
        });
      });

      proc.on('error', (err) => settle(() => reject(err)));
    });
  }
}
