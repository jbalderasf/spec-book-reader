import { Module } from '@nestjs/common';
import { TaskCommand } from './commands/task.command';

@Module({
  imports: [],
  controllers: [],
  providers: [TaskCommand],
})
export class CliModule { }
