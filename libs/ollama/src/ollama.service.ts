import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatOllama } from '@langchain/ollama';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ModelConfig, ModelProvider } from 'sbr/core';

@Injectable()
export class OllamaService extends ModelProvider {
  constructor(private configService: ConfigService) {
    super();
  }

  getModel(config?: ModelConfig): BaseChatModel {
    const { temperature = 0.7 } = config || {};
    return new ChatOllama({
      model: 'llama3.2',
      baseUrl: this.configService.get<string>('OLLAMA_URL'),
      temperature,
    });
  }
}
