import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';
import { ApiClient } from './api-client.decorator';
import type { ApiKeyEntry } from './api-key.interface';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';

@ApiTags('Auth')
@ApiSecurity('ApiKey')
@UseGuards(ApiKeyGuard)
@Controller('auth')
export class AuthController {
  @Get('me')
  @ApiOperation({ summary: 'Validate API key and return client identity' })
  me(@ApiClient() client: ApiKeyEntry) {
    return {
      client: client.client,
      scopes: client.scopes,
    };
  }
}
