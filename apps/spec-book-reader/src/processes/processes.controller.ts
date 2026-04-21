import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  HttpCode,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProcessesService } from './processes.service';
import { LaunchProcessDto } from './dto/launch-process.dto';

@Controller('processes')
export class ProcessesController {
  constructor(private readonly processesService: ProcessesService) {}

  @Post()
  launch(@Body() dto: LaunchProcessDto) {
    return this.processesService.launch(dto);
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  launchFromFile(@UploadedFile() file: Express.Multer.File) {
    return this.processesService.launchFromFile(file);
  }

  @Get()
  findAll() {
    return this.processesService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.processesService.findOne(id);
  }

  @Patch(':id/pause')
  @HttpCode(200)
  pause(@Param('id') id: string) {
    return this.processesService.pause(id);
  }

  @Patch(':id/resume')
  @HttpCode(200)
  resume(@Param('id') id: string) {
    return this.processesService.resume(id);
  }

  @Delete(':id')
  @HttpCode(200)
  cancel(@Param('id') id: string) {
    return this.processesService.cancel(id);
  }
}
