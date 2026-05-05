import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LaunchProcessDto {
  @ApiProperty({ example: '/absolute/path/to/file.pdf', description: 'Ruta absoluta al archivo PDF' })
  pdfUrl: string;

  @ApiPropertyOptional({ enum: ['pdf-to-md', 'markitdown'], default: 'pdf-to-md', description: 'Converter PDF a usar' })
  converterType?: 'pdf-to-md' | 'markitdown';

  @ApiPropertyOptional({ default: false, description: 'Extraer imágenes embebidas (solo con converterType=markitdown)' })
  extractImages?: boolean;
}
