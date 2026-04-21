import { ApiProperty } from '@nestjs/swagger';

export class LaunchProcessDto {
  @ApiProperty({ example: '/absolute/path/to/file.pdf', description: 'Ruta absoluta al archivo PDF' })
  pdfUrl: string;
}
