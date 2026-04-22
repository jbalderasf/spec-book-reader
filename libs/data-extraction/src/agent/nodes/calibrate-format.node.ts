import { Injectable, Logger, Inject } from '@nestjs/common';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import { CALIBRATE_MODEL_PROVIDER, ModelProvider } from 'sbr/core';
import type { AgentTraceCallback } from 'sbr/agent-trace';
import { CheckpointService } from '../checkpoint.service';
import type { ExtractionStateType } from '../extraction.state';
import {
  CALIBRATION_SYSTEM_PROMPT,
  buildCalibrationUserMessage,
} from '../prompts/calibration.prompt';
import type { FormatDescriptor } from '../types/extraction.types';

const CALIBRATION_PAGES = 5;

function extractJson(text: string): unknown {
  const match =
    text.match(/```json\s*([\s\S]*?)\s*```/) ??
    text.match(/```\s*([\s\S]*?)\s*```/) ??
    text.match(/(\{[\s\S]*\})/s);
  return JSON.parse(match ? match[1] : text);
}

@Injectable()
export class CalibrateFormatNode {
  private readonly logger = new Logger(CalibrateFormatNode.name);

  constructor(
    @Inject(CALIBRATE_MODEL_PROVIDER) private readonly modelProvider: ModelProvider,
    private readonly checkpointService: CheckpointService,
  ) {}

  async node(
    state: ExtractionStateType,
    config?: RunnableConfig,
  ): Promise<Partial<ExtractionStateType>> {
    const onProgress = config?.configurable?.onProgress as
      | ((p: number, msg?: string) => void)
      | undefined;

    onProgress?.(0, 'Calibrando formato...');

    const samplePages = state.pages
      .slice(0, CALIBRATION_PAGES)
      .map((p) => p.cleanText)
      .filter((t) => t.trim().length > 0);

    const model = this.modelProvider.getModel({ temperature: 0 });
    const userMessage = buildCalibrationUserMessage(samplePages);
    const traceCallback = config?.configurable?.traceCallback as AgentTraceCallback | undefined;
    const invokeOptions = traceCallback ? { callbacks: [traceCallback], runName: 'calibrate-format' } : {};

    let formatDescriptor: FormatDescriptor;

    try {
      const response = await model.invoke(
        [new SystemMessage(CALIBRATION_SYSTEM_PROMPT), new HumanMessage(userMessage)],
        invokeOptions,
      );

      const content =
        typeof response.content === 'string' ? response.content : JSON.stringify(response.content);

      formatDescriptor = extractJson(content) as FormatDescriptor;
      this.logger.log(
        `[CalibrateFormatNode] Format detected: itemStartSignal="${formatDescriptor.itemStartSignal}"`,
      );
    } catch (e) {
      this.logger.warn(
        `[CalibrateFormatNode] Calibration failed, using empty descriptor: ${(e as Error).message}`,
      );
      formatDescriptor = {
        itemStartSignal: '',
        pagesPerItem: 'variable',
        continuationSignal: '',
        itemEndSignal: '',
        noisePatterns: [],
        tocPatterns: [],
        footerText: '',
        knownFields: [],
        ocrArtifacts: [],
        itemIdPattern: '',
        notes: 'Calibration failed — extraction in degraded mode',
      };
    }

    await this.checkpointService.saveFormatDescriptor(state.checkpointDir, formatDescriptor);

    return { formatDescriptor };
  }
}
