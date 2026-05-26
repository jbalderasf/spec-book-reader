import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { ApiKeyGuard } from './api-key.guard';
import { ApiKeysService } from './api-keys.service';

@Module({
  controllers: [AuthController],
  providers: [ApiKeysService, ApiKeyGuard],
  exports: [ApiKeyGuard, ApiKeysService],
})
export class AuthModule {}
