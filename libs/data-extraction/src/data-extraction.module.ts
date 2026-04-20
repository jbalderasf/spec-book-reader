import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OpenrouterModule, OpenrouterService } from 'sbr/openrouter';
import { OllamaModule, OllamaService } from 'sbr/ollama';
import { MODEL_PROVIDER, ModelProvider } from 'sbr/core';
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

@Module({
  imports: [ConfigModule, OpenrouterModule, OllamaModule, AgentTraceModule],
  providers: [
    {
      provide: MODEL_PROVIDER,
      inject: [ConfigService, OpenrouterService, OllamaService],
      useFactory: (
        config: ConfigService,
        openrouter: OpenrouterService,
        ollama: OllamaService,
      ): ModelProvider => {
        const provider = config.get<string>('LLM_PROVIDER', 'openrouter');
        return provider === 'ollama' ? ollama : openrouter;
      },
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
