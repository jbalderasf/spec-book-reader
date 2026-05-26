import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ApiKeyEntry } from './api-key.interface';

export const ApiClient = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ApiKeyEntry => {
    return ctx.switchToHttp().getRequest().apiClient;
  },
);
