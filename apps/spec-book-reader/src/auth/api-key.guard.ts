import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { ApiKeysService } from './api-keys.service';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly apiKeys: ApiKeysService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const key = request.headers['x-api-key'] as string | undefined;

    if (!key) {
      throw new UnauthorizedException('Missing x-api-key header');
    }

    const entry = this.apiKeys.find(key);

    if (!entry) {
      throw new UnauthorizedException('Invalid API key');
    }

    (request as any).apiClient = entry;

    return true;
  }
}
