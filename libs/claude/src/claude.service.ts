import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatAnthropic } from '@langchain/anthropic';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ModelConfig, ModelProvider } from 'sbr/core';

@Injectable()
export class ClaudeService extends ModelProvider {
  constructor(
    private configService: ConfigService,
    private modelOverride?: string,
  ) {
    super();
  }

  getModel(config?: ModelConfig): BaseChatModel {
    const { temperature = 0.7 } = config || {};
    const model = this.modelOverride ?? this.configService.get<string>('CLAUDE_MODEL', 'claude-sonnet-4-6');
    return new ChatAnthropic({
      model,
      temperature,
      apiKey: this.configService.get<string>('CLAUDE_API_KEY'),
    });
  }
}
