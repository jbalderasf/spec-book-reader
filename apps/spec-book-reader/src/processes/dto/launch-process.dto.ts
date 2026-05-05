import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LaunchProcessDto {
  @ApiProperty({ example: '/absolute/path/to/file.pdf', description: 'Ruta absoluta al archivo PDF' })
  pdfUrl: string;

  @ApiPropertyOptional({ enum: ['pdf-to-md', 'markitdown'], description: 'Converter PDF a usar (default: PDF_CONVERTER_TYPE env var)' })
  converterType?: 'pdf-to-md' | 'markitdown';
}
