import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ProcessMonitorModule } from 'sbr/process-monitor';
import { ProcessesModule } from './processes/processes.module';
import { FilesModule } from './files/files.module';
import { RabbitMQGlobalModule } from './rabbitmq.global.module';
import { JobEventsHelper } from 'sbr/core';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    RabbitMQGlobalModule,
    ProcessMonitorModule,
    ProcessesModule,
    FilesModule,
  ],
  controllers: [AppController],
  providers: [AppService, JobEventsHelper],
})
export class AppModule {}
