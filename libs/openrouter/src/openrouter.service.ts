import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { ModelConfig, ModelProvider } from 'sbr/core';

@Injectable()
export class OpenrouterService extends ModelProvider {
  constructor(
    private configService: ConfigService,
    private modelOverride?: string,
  ) {
    super();
  }

  getModel(config?: ModelConfig): BaseChatModel {
    const { temperature = 0.8 } = config || {};
    const model = this.modelOverride ?? this.configService.get<string>('OPENROUTER_MODEL');
    return new ChatOpenAI({
      temperature,
      modelName: model,
      configuration: {
        apiKey: this.configService.get<string>('OPENROUTER_API_KEY'),
        baseURL: 'https://openrouter.ai/api/v1',
      },
    });
  }
}
