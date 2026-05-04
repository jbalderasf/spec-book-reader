import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { MARKITDOWN_QUEUE, StateJobPayload } from 'sbr/core';
import { spawn } from 'child_process';
import * as path from 'path';

type PythonEvent = {
  type: string;
  percentage?: number;
  step?: string;
  message?: string;
  outputFile?: string;
  outputDir?: string;
  imagesDir?: string;
  totalPages?: number;
  jobId?: string;
};

@Processor(MARKITDOWN_QUEUE)
export class MarkitdownProcessor extends WorkerHost {
  private readonly logger = new Logger(MarkitdownProcessor.name);

  constructor(private readonly configService: ConfigService) {
    super();
  }

  async process(job: Job<StateJobPayload>): Promise<any> {
    const { filePath, jobId, singleFile, extractImages } = job.data.data as {
      filePath: string;
      jobId?: string;
      singleFile?: boolean;
      extractImages?: boolean;
    };

    const scriptPath =
      process.env.MARKITDOWN_WORKER_PATH ??
      path.resolve(process.cwd(), '..', 'markitdown-worker', 'main.py');

    const pythonBin =
      process.env.MARKITDOWN_PYTHON ??
      path.resolve(path.dirname(scriptPath), '.venv', 'bin', 'python3.12');

    const outPath = this.configService.get<string>('OUT_PATH', 'out');

    const result = await new Promise<PythonEvent>((resolve, reject) => {
      const args = [scriptPath, 'convert-pdf-job', filePath];
      if (jobId) args.push('--id', jobId);
      if (singleFile) args.push('--single-file');
      if (extractImages) args.push('--extract-images');

      const proc = spawn(pythonBin, args, {
        env: { ...process.env, OUT_PATH: outPath },
      });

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
            const event = JSON.parse(line) as PythonEvent;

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

    return result;
  }
}
