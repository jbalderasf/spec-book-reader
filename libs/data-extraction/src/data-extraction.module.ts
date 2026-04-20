import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OpenrouterModule } from 'sbr/openrouter';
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
  imports: [ConfigModule, OpenrouterModule],
  providers: [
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
