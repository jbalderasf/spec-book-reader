import { Injectable, OnModuleInit } from '@nestjs/common';
import { StateGraph, END, START } from '@langchain/langgraph';
import { ExtractionState, ExtractionStateType } from './extraction.state';
import { LoadPagesNode } from './nodes/load-pages.node';
import { PreprocessPageNode } from './nodes/preprocess-page.node';
import { CalibrateFormatNode } from './nodes/calibrate-format.node';
import { FilterPageNode } from './nodes/filter-page.node';
import { ExtractPageNode } from './nodes/extract-page.node';
import { FinalizeItemsNode } from './nodes/finalize-items.node';

function routeFromPreprocess(state: ExtractionStateType): string {
  return state.isResuming ? 'filterPage' : 'calibrateFormat';
}

function routeFromFilter(state: ExtractionStateType): string {
  if (state.pageClassification === 'end') return 'finalizeItems';
  if (state.pageClassification !== 'valid') return 'filterPage';
  return 'extractPage';
}

function routeAfterExtract(state: ExtractionStateType): string {
  return state.currentPageIndex < state.totalPages ? 'filterPage' : 'finalizeItems';
}

@Injectable()
export class ExtractionGraph implements OnModuleInit {
  private graph: ReturnType<typeof this.buildGraph>;

  constructor(
    private readonly loadPagesNode: LoadPagesNode,
    private readonly preprocessPageNode: PreprocessPageNode,
    private readonly calibrateFormatNode: CalibrateFormatNode,
    private readonly filterPageNode: FilterPageNode,
    private readonly extractPageNode: ExtractPageNode,
    private readonly finalizeItemsNode: FinalizeItemsNode,
  ) {}

  onModuleInit() {
    this.graph = this.buildGraph();
  }

  private buildGraph() {
    return new StateGraph(ExtractionState)
      .addNode('loadPages', (s) => this.loadPagesNode.node(s))
      .addNode('preprocessPages', (s) => this.preprocessPageNode.node(s))
      .addNode('calibrateFormat', (s, c) => this.calibrateFormatNode.node(s, c))
      .addNode('filterPage', (s) => this.filterPageNode.node(s))
      .addNode('extractPage', (s, c) => this.extractPageNode.node(s, c))
      .addNode('finalizeItems', (s) => this.finalizeItemsNode.node(s))
      .addEdge(START, 'loadPages')
      .addEdge('loadPages', 'preprocessPages')
      .addConditionalEdges('preprocessPages', routeFromPreprocess, [
        'calibrateFormat',
        'filterPage',
      ])
      .addEdge('calibrateFormat', 'filterPage')
      .addConditionalEdges('filterPage', routeFromFilter, ['extractPage', 'filterPage', 'finalizeItems'])
      .addConditionalEdges('extractPage', routeAfterExtract, ['filterPage', 'finalizeItems'])
      .addEdge('finalizeItems', END)
      .compile();
  }

  async invoke(
    initialState: Partial<ExtractionStateType>,
    config?: { configurable?: Record<string, unknown>; recursionLimit?: number },
  ): Promise<ExtractionStateType> {
    return this.graph.invoke(initialState, config) as Promise<ExtractionStateType>;
  }
}
