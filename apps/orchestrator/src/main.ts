import { NestFactory } from '@nestjs/core';
import { OrchestratorModule } from './orchestrator.module';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(OrchestratorModule);
  const configService = app.get(ConfigService);
  const port = configService.get<number>('ORCHESTRATOR_PORT') ?? 3001;
  await app.listen(port);

  Logger.log(`🚀 Orchestrator is running on: http://localhost:${port}`);
}
bootstrap();