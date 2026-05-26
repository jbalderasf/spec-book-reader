import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  HttpCode,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { createReadStream, existsSync } from 'fs';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
  ApiBody,
  ApiConsumes,
  ApiProperty,
  ApiPropertyOptional,
  ApiSecurity,
} from '@nestjs/swagger';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { ApiClient } from '../auth/api-client.decorator';
import type { ApiKeyEntry } from '../auth/api-key.interface';
import { ProcessesService } from './processes.service';
import { LaunchProcessDto } from './dto/launch-process.dto';

class UploadFileDto {
  @ApiProperty({ type: 'string', format: 'binary', description: 'Archivo PDF a procesar' })
  file: Express.Multer.File;

  @ApiPropertyOptional({ enum: ['pdf-to-md', 'markitdown'], description: 'Converter PDF a usar (default: PDF_CONVERTER_TYPE env var)' })
  converterType?: string;

  @ApiPropertyOptional({ example: '1-10,25-30', description: 'Rangos de páginas a extraer. Sobreescribe EXTRACT_PAGE_RANGES del .env' })
  pageRanges?: string;

  @ApiPropertyOptional({ example: 'user-123', description: 'ID del usuario propietario del proceso' })
  userId?: string;
}

class ProcessIdResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  processId: string;
}

@ApiTags('processes')
@ApiSecurity('ApiKey')
@UseGuards(ApiKeyGuard)
@Controller('processes')
export class ProcessesController {
  constructor(private readonly processesService: ProcessesService) {}

  @Post()
  @ApiOperation({ summary: 'Lanzar proceso por ruta de archivo' })
  @ApiResponse({ status: 201, type: ProcessIdResponseDto })
  launch(@Body() dto: LaunchProcessDto, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.launch(dto, client.client);
  }

  @Post('upload')
  @ApiOperation({ summary: 'Subir archivo PDF y lanzar proceso' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadFileDto })
  @ApiResponse({ status: 201, type: ProcessIdResponseDto })
  @UseInterceptors(FileInterceptor('file'))
  launchFromFile(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { converterType?: string; pageRanges?: string; userId?: string },
    @ApiClient() client: ApiKeyEntry,
  ) {
    return this.processesService.launchFromFile(
      file,
      {
        converterType: body.converterType as 'pdf-to-md' | 'markitdown' | undefined,
        pageRanges: body.pageRanges,
        userId: body.userId,
      },
      client.client,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Listar procesos (filtrar por user_id si se provee)' })
  @ApiQuery({ name: 'user_id', required: false, description: 'Filtrar por usuario' })
  findAll(@ApiClient() client: ApiKeyEntry, @Query('user_id') userId?: string) {
    return this.processesService.findAll(client.client, userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener proceso por ID' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  @ApiResponse({ status: 404, description: 'Proceso no encontrado' })
  findOne(@Param('id') id: string, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.findOne(id, client.client);
  }

  @Patch(':id/pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pausar proceso en ejecución' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  @ApiResponse({ status: 400, description: 'Proceso no está en ejecución' })
  @ApiResponse({ status: 404, description: 'Proceso no encontrado' })
  pause(@Param('id') id: string, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.pause(id, client.client);
  }

  @Patch(':id/resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reanudar proceso pausado' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  @ApiResponse({ status: 400, description: 'Proceso no está pausado' })
  @ApiResponse({ status: 404, description: 'Proceso no encontrado' })
  resume(@Param('id') id: string, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.resume(id, client.client);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancelar proceso' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  @ApiResponse({ status: 404, description: 'Proceso no encontrado' })
  cancel(@Param('id') id: string, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.cancel(id, client.client);
  }

  @Get(':id/items')
  @ApiOperation({ summary: 'Obtener ítems extraídos del proceso' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  @ApiResponse({ status: 200, description: 'Array de SpecbookItem (vacío si aún no hay extracción)' })
  getItems(@Param('id') id: string, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.getItems(id, client.client);
  }

  @Get(':id/checkpoint')
  @ApiOperation({ summary: 'Obtener checkpoint de extracción LLM' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  @ApiResponse({ status: 200, description: 'ExtractionCheckpoint o null' })
  getCheckpoint(@Param('id') id: string, @ApiClient() client: ApiKeyEntry) {
    return this.processesService.getCheckpoint(id, client.client);
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'Descargar el PDF asociado al proceso' })
  @ApiParam({ name: 'id', description: 'processId UUID' })
  async getPdf(
    @Param('id') id: string,
    @ApiClient() client: ApiKeyEntry,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const pdfPath = await this.processesService.getPdfUrl(id, client.client);
    if (!existsSync(pdfPath)) {
      res.status(404).end();
      return undefined as unknown as StreamableFile;
    }
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
    });
    return new StreamableFile(createReadStream(pdfPath));
  }
}
