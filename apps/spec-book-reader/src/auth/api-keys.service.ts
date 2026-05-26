import { Injectable, OnModuleInit } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ApiKeyEntry } from './api-key.interface';

@Injectable()
export class ApiKeysService implements OnModuleInit {
  private keys: ApiKeyEntry[] = [];

  onModuleInit() {
    const filePath = join(process.cwd(), 'config', 'api-keys.json');
    this.keys = JSON.parse(readFileSync(filePath, 'utf-8')) as ApiKeyEntry[];
  }

  find(key: string): ApiKeyEntry | undefined {
    return this.keys.find((entry) => entry.key === key);
  }
}
