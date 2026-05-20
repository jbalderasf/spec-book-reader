import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const apiKey = this.config.get<string>('AGENT_API_KEY', '');
    if (!apiKey) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const auth = (req.headers['authorization'] ?? '') as string;
    if (!auth.startsWith('Bearer ')) return false;
    return auth.slice(7) === apiKey;
  }
}
