import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';

@Injectable()
export class OpenrouterService {
  constructor(private configService: ConfigService) {}
  getModel(): BaseChatModel {
    return new ChatOpenAI({
      temperature: 0.8,
      modelName: this.configService.get<string>('OPENROUTER_MODEL'),
      configuration: {
        apiKey: this.configService.get<string>('OPENROUTER_API_KEY'),
        baseURL: 'https://openrouter.ai/api/v1',
      },
    });
  }
}
