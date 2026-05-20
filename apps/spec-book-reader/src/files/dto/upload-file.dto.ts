import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UploadFileBodyDto {
  @ApiProperty({ description: 'ID del usuario dueño del archivo' })
  user_id: string;

  @ApiProperty({ description: 'Nombre original del archivo para mostrar en UI' })
  original_name: string;

  @ApiPropertyOptional({
    description: 'Contexto del presupuesto serializado como JSON string',
    example: '{"budget_id":12345,"default_currency":"USD","available_uom_codes":["EA","LF"]}',
  })
  budget_context?: string;
}

export class UploadFileDto extends UploadFileBodyDto {
  @ApiProperty({ type: 'string', format: 'binary', description: 'Archivo PDF' })
  file: Express.Multer.File;
}
