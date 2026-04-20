import { BaseChatModel } from '@langchain/core/language_models/chat_models';

export interface ModelConfig {
  temperature?: number;
}

export abstract class ModelProvider {
  abstract getModel(config?: ModelConfig): BaseChatModel;
}

export const MODEL_PROVIDER = 'MODEL_PROVIDER';
export const CALIBRATE_MODEL_PROVIDER = 'CALIBRATE_MODEL_PROVIDER';
export const EXTRACT_MODEL_PROVIDER = 'EXTRACT_MODEL_PROVIDER';
