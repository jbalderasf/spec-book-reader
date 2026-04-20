import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatOllama } from '@langchain/ollama';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ModelConfig, ModelProvider } from 'sbr/core';

@Injectable()
export class OllamaService extends ModelProvider {
  constructor(
    private configService: ConfigService,
    private modelOverride?: string,
  ) {
    super();
  }

  getModel(config?: ModelConfig): BaseChatModel {
    const { temperature = 0.7 } = config || {};
    const model = this.modelOverride ?? this.configService.get<string>('OLLAMA_MODEL', 'llama3.2');
    return new ChatOllama({
      model,
      baseUrl: this.configService.get<string>('OLLAMA_URL'),
      temperature,
    });
  }
}
