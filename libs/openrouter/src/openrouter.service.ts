import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { ModelConfig, ModelProvider } from 'sbr/core';

@Injectable()
export class OpenrouterService extends ModelProvider {
  constructor(private configService: ConfigService) {
    super();
  }

  getModel(config?: ModelConfig): BaseChatModel {
    const { temperature = 0.8 } = config || {};
    return new ChatOpenAI({
      temperature,
      modelName: this.configService.get<string>('OPENROUTER_MODEL'),
      configuration: {
        apiKey: this.configService.get<string>('OPENROUTER_API_KEY'),
        baseURL: 'https://openrouter.ai/api/v1',
      },
    });
  }
}
