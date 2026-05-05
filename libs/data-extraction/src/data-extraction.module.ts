import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OpenrouterService } from 'sbr/openrouter';
import { OllamaService } from 'sbr/ollama';
import { ClaudeService } from 'sbr/claude';
import { CALIBRATE_MODEL_PROVIDER, EXTRACT_MODEL_PROVIDER, ModelProvider } from 'sbr/core';
import { AgentTraceModule } from 'sbr/agent-trace';
import { CheckpointService } from './agent/checkpoint.service';
import { ExtractionGraph } from './agent/extraction.graph';
import { CalibrateFormatNode } from './agent/nodes/calibrate-format.node';
import { ExtractPageNode } from './agent/nodes/extract-page.node';
import { FilterPageNode } from './agent/nodes/filter-page.node';
import { FinalizeItemsNode } from './agent/nodes/finalize-items.node';
import { LoadPagesNode } from './agent/nodes/load-pages.node';
import { PreprocessPageNode } from './agent/nodes/preprocess-page.node';
import { DataExtractionService } from './data-extraction.service';

function buildProvider(
  config: ConfigService,
  providerKey: string,
  modelKey: string,
  defaultProvider: string,
  defaultModel: string,
): ModelProvider {
  const provider = config.get<string>(providerKey, defaultProvider);
  const model = config.get<string>(modelKey, defaultModel);
  if (provider === 'ollama') return new OllamaService(config, model);
  if (provider === 'claude') return new ClaudeService(config, model);
  return new OpenrouterService(config, model);
}

@Module({
  imports: [ConfigModule, AgentTraceModule],
  providers: [
    {
      provide: CALIBRATE_MODEL_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ModelProvider =>
        buildProvider(
          config,
          'CALIBRATE_LLM_PROVIDER',
          'CALIBRATE_LLM_MODEL',
          'openrouter',
          'nvidia/nemotron-3-super-120b-a12b:free',
        ),
    },
    {
      provide: EXTRACT_MODEL_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ModelProvider =>
        buildProvider(
          config,
          'EXTRACT_LLM_PROVIDER',
          'EXTRACT_LLM_MODEL',
          'ollama',
          'llama3.2',
        ),
    },
    CheckpointService,
    LoadPagesNode,
    PreprocessPageNode,
    CalibrateFormatNode,
    FilterPageNode,
    ExtractPageNode,
    FinalizeItemsNode,
    ExtractionGraph,
    DataExtractionService,
  ],
  exports: [DataExtractionService],
})
export class DataExtractionModule {}
