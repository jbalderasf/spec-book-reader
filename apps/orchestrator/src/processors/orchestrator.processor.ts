import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ORCHESTRATOR_QUEUE, READ_SPECBOOK_JOB, StateJobPayload } from 'sbr/core';
import { spawn } from 'child_process';
import * as path from 'path';

type PythonEvent = {
  type: string;
  percentage?: number;
  step?: string;
  message?: string;
  outputDir?: string;
  totalPages?: number;
  jobId?: string;
};

@Processor(ORCHESTRATOR_QUEUE)
export class OrchestratorProcessor extends WorkerHost {
  private readonly logger = new Logger(OrchestratorProcessor.name);

  async process(job: Job<StateJobPayload>): Promise<any> {
    if (job.name === READ_SPECBOOK_JOB) {
      return this.processReadSpecbook(job);
    }
    return this.processConvertPdf(job);
  }

  private async processReadSpecbook(job: Job<StateJobPayload>): Promise<any> {
    const { pdfUrl } = job.data.data as { pdfUrl: string };

    const step1Result = await this.runPythonConvert(job, pdfUrl, 'Procesando archivo pdf...');

    // Step 2: Extract data with LLM (pendiente de implementación)
    // const step2Result = await this.runLlmExtract(job, step1Result.outputDir, 'Extrayendo datos...');

    return step1Result;
  }

  private processConvertPdf(job: Job<StateJobPayload>): Promise<any> {
    const { pdfPath } = job.data.data as { pdfPath: string };
    return this.runPythonConvert(job, pdfPath, null);
  }

  private runPythonConvert(
    job: Job<StateJobPayload>,
    filePath: string,
    stepLabel: string | null,
  ): Promise<any> {
    const scriptPath =
      process.env.PDF_PARSER_PATH ??
      path.resolve(process.cwd(), '..', 'pdf-to-md-parser', 'main.py');

    const pythonBin =
      process.env.PDF_PARSER_PYTHON ??
      path.resolve(path.dirname(scriptPath), '.venv', 'bin', 'python3');

    return new Promise((resolve, reject) => {
      const proc = spawn(pythonBin, [scriptPath, 'convert-pdf-job', filePath]);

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
                .updateProgress({ percentage: event.percentage, step: stepLabel ?? event.step })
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
