/**
 * Generates docs/openapi.json from the live NestJS app metadata.
 * Does not require Redis to be running — BullMQ connects lazily.
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register scripts/generate-openapi.ts
 *   npm run docs:openapi
 */
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { AppModule } from '../apps/spec-book-reader/src/app.module';

async function generate() {
  const app = await NestFactory.create(AppModule, { logger: false });

  const config = new DocumentBuilder()
    .setTitle('Spec Book Reader — Agent API')
    .setDescription(
      'API para subir PDFs, monitorear extracción de FF&E/OS&E y consumir resultados. ' +
      'Referencia de integración para InternalMVCCore (.NET portal).',
    )
    .setVersion('1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'API Key' },
      'Bearer',
    )
    .addServer('http://localhost:4101', 'Local development')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  const outPath = resolve(__dirname, '..', 'docs', 'openapi.json');
  mkdirSync(resolve(__dirname, '..', 'docs'), { recursive: true });
  writeFileSync(outPath, JSON.stringify(document, null, 2), 'utf-8');

  console.log(`✓ OpenAPI spec written to ${outPath}`);

  await app.close();
  process.exit(0);
}

generate().catch((err) => {
  console.error('Failed to generate OpenAPI spec:', err);
  process.exit(1);
});
