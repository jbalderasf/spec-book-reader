import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';

@Global()
@Module({
  imports: [
    RabbitMQModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('RABBITMQ_URL', 'amqp://localhost:5672'),
        exchanges: [
          { name: 'job-events', type: 'topic' },
          { name: 'dlx', type: 'direct' },
        ],
        prefetchCount: 1,
        connectionInitOptions: { wait: true, timeout: 20_000 },
      }),
    }),
  ],
  exports: [RabbitMQModule],
})
export class RabbitMQGlobalModule {}
