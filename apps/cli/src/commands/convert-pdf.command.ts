import { Command, CommandRunner, Option } from 'nest-commander';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { randomUUID } from 'crypto';
import { PDF_TO_MD_QUEUE, MARKITDOWN_QUEUE, StateJobPayload } from 'sbr/core';
import { ConfigService } from '@nestjs/config';

interface ConvertPdfOptions {
  singleFile?: boolean;
}

const BAR_WIDTH = 35;

function renderBar(percentage: number, step: string): void {
  const filled = Math.round((percentage / 100) * BAR_WIDTH);
  const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
  const pct = String(percentage).padStart(3);
  process.stdout.write(`\r  [${bar}] ${pct}%  ${step.padEnd(50)}`);
}

@Command({
  name: 'convert-pdf',
  description: 'Convierte un PDF a Markdown usando el converter configurado en PDF_CONVERTER_TYPE',
  arguments: '<pdfPath>',
})
export class ConvertPdfCommand extends CommandRunner {
  constructor(
    private readonly configService: ConfigService,
    private readonly amqpConnection: AmqpConnection,
  ) {
    super();
  }

  @Option({ flags: '--single-file', description: 'Combinar todas las páginas en un solo archivo Markdown' })
  parseSingleFile(): boolean {
    return true;
  }

  async run(passedParam: string[], options?: ConvertPdfOptions): Promise<void> {
    const pdfPath = passedParam.join(' ');
    const singleFile = options?.singleFile ?? false;

    const converterType = this.configService.get<string>('PDF_CONVERTER_TYPE', 'pdf-to-md');
    const useMarkitdown = converterType === 'markitdown';
    const queueName = useMarkitdown ? MARKITDOWN_QUEUE : PDF_TO_MD_QUEUE;

    const jobId = randomUUID();

    const payload: StateJobPayload = {
      sessionId: randomUUID(),
      channel: 'cli',
      channelId: randomUUID(),
      data: { filePath: pdfPath, singleFile },
    };

    console.log(`\n  Convirtiendo PDF con ${useMarkitdown ? 'MarkItDown' : 'pdf-to-md'}…\n`);

    const ch = this.amqpConnection.managedChannel;
    const { queue: eventQ } = await ch.assertQueue('', { exclusive: true, autoDelete: true });
    await ch.bindQueue(eventQ, 'job-events', `${jobId}.progress`);
    await ch.bindQueue(eventQ, 'job-events', `${jobId}.completed`);
    await ch.bindQueue(eventQ, 'job-events', `${jobId}.failed`);

    // Subscribe before publishing to avoid missing events
    const waitForResult = new Promise<void>((resolve, reject) => {
      void ch.consume(eventQ, (msg) => {
        if (!msg) return;
        ch.ack(msg);
        const routingKey = msg.fields.routingKey;
        let data: any;
        try {
          data = JSON.parse(msg.content.toString());
        } catch {
          return;
        }

        if (routingKey.endsWith('.progress')) {
          const { percentage, step } = data as { percentage: number; step: string };
          renderBar(percentage, step);
        } else if (routingKey.endsWith('.completed')) {
          process.stdout.write('\n');
          const result = (data as { result?: any })?.result ?? data;
          try {
            console.log(`\n  ✓ Conversión completada`);
            if (result.outputFile) console.log(`  Archivo de salida:    ${result.outputFile}`);
            if (result.outputDir) console.log(`  Directorio de salida: ${result.outputDir}`);
            if (result.imagesDir) console.log(`  Imágenes extraídas:   ${result.imagesDir}`);
            if (result.totalPages) console.log(`  Páginas procesadas:   ${result.totalPages}`);
          } catch {
            console.log(`\n  ✓ Conversión completada`);
          }
          resolve();
        } else if (routingKey.endsWith('.failed')) {
          process.stdout.write('\n');
          const reason = (data as { reason?: string })?.reason ?? 'Unknown error';
          console.error(`\n  ✗ Error: ${reason}`);
          reject(new Error(reason));
        }
      });
    });

    await this.amqpConnection.publish('', queueName, payload, {
      correlationId: jobId,
      persistent: true,
    });

    renderBar(0, 'Esperando worker…');

    await waitForResult;
  }
}
