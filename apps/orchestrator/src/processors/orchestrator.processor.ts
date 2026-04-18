import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ORCHESTRATOR_QUEUE, StateJobPayload } from 'sbr/core';

@Processor(ORCHESTRATOR_QUEUE)
export class OrchestratorProcessor extends WorkerHost {
  private readonly logger = new Logger(OrchestratorProcessor.name);

  async process(job: Job<StateJobPayload>): Promise<any> {
    let progress = 0;

    for (let i = 0; i < 10; i++) {
      // Simulación de tarea pesada
      await this.doSomethingExpensive();

      progress += 10;

      // Reportar progreso a Redis
      await job.updateProgress(progress);

      // Opcional: Si quieres enviar un mensaje específico al CLI
      // await job.updateProgress({ step: 'Procesando imágenes', percentage: progress });
    }

    return { result: 'Tarea completada', data: job.data };
  }

  private async doSomethingExpensive() {
    return new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
