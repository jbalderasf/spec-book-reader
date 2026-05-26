import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Query,
  Body,
  Headers,
  HttpCode,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiHeader,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { ApiClient } from '../auth/api-client.decorator';
import type { ApiKeyEntry } from '../auth/api-key.interface';
import { FilesService } from './files.service';
import { UploadFileDto } from './dto/upload-file.dto';

@ApiTags('api/v1/files')
@ApiBearerAuth()
@Controller('api/v1/files')
@UseGuards(ApiKeyGuard)
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: 'Subir PDF y lanzar extracción asíncrona' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadFileDto })
  @ApiResponse({ status: 202, description: 'Job aceptado' })
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body('user_id') userId: string,
    @Body('original_name') originalName: string,
    @ApiClient() client: ApiKeyEntry,
    @Body('budget_context') budgetContext?: string,
  ) {
    if (!file) throw new BadRequestException('file is required');
    if (!userId) throw new BadRequestException('user_id is required');
    return this.filesService.upload(file, userId, originalName ?? file.originalname, client.client, budgetContext);
  }

  @Get()
  @ApiOperation({ summary: 'Listar archivos del usuario' })
  @ApiQuery({ name: 'user_id', required: true })
  async list(@Query('user_id') userId: string, @ApiClient() client: ApiKeyEntry) {
    if (!userId) throw new BadRequestException('user_id is required');
    const files = await this.filesService.list(userId, client.client);
    return { user_id: userId, files };
  }

  @Get(':fileId/status')
  @ApiOperation({ summary: 'Estado puntual de un archivo' })
  @ApiParam({ name: 'fileId', description: 'UUID del archivo' })
  getStatus(@Param('fileId') fileId: string, @ApiClient() client: ApiKeyEntry) {
    return this.filesService.getStatus(fileId, client.client);
  }

  @Get(':fileId/result')
  @ApiOperation({ summary: 'JSON de extracción completo (solo si status=completed)' })
  @ApiParam({ name: 'fileId', description: 'UUID del archivo' })
  @ApiResponse({ status: 409, description: 'Archivo aún no completado' })
  getResult(@Param('fileId') fileId: string, @ApiClient() client: ApiKeyEntry) {
    return this.filesService.getResult(fileId, client.client);
  }

  @Delete(':fileId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar archivo y resultado del repositorio' })
  @ApiParam({ name: 'fileId', description: 'UUID del archivo' })
  @ApiHeader({ name: 'X-User-Id', required: true })
  @ApiResponse({ status: 403, description: 'El archivo no pertenece al usuario' })
  async delete(
    @Param('fileId') fileId: string,
    @Headers('x-user-id') userId: string,
    @ApiClient() client: ApiKeyEntry,
  ) {
    if (!userId) throw new BadRequestException('X-User-Id header is required');
    await this.filesService.delete(fileId, userId, client.client);
  }
}
