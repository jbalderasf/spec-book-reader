import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LaunchProcessDto {
  @ApiProperty({ example: '/absolute/path/to/file.pdf', description: 'Ruta absoluta al archivo PDF' })
  pdfUrl: string;

  @ApiPropertyOptional({ enum: ['pdf-to-md', 'markitdown'], description: 'Converter PDF a usar (default: PDF_CONVERTER_TYPE env var)' })
  converterType?: 'pdf-to-md' | 'markitdown';

  @ApiPropertyOptional({ example: '1-10,25-30', description: 'Rangos de páginas a extraer, separados por coma. Sobreescribe EXTRACT_PAGE_RANGES del .env' })
  pageRanges?: string;

  @ApiPropertyOptional({ example: 'user-123', description: 'ID del usuario propietario del proceso' })
  userId?: string;
}
