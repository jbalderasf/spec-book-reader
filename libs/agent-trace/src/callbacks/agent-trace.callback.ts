import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { Serialized } from '@langchain/core/load/serializable';
import { LLMResult } from '@langchain/core/outputs';
import { BaseMessage } from '@langchain/core/messages';
import { TraceProvider } from '../providers/trace-provider.interface';

interface PendingStep {
  startTime: number;
  modelName: string;
  inputText: unknown;
  fallbackNodeName?: string;
}

export class AgentTraceCallback extends BaseCallbackHandler {
  name = 'AgentTraceCallback';

  private readonly nodeNames = new Map<string, string>();
  private readonly runParents = new Map<string, string>();
  private readonly pendingSteps = new Map<string, PendingStep>();

  constructor(
    private readonly traceRunId: string,
    private readonly traceProvider: TraceProvider,
  ) {
    super();
  }

  override async handleChainStart(
    _chain: Serialized,
    _inputs: Record<string, unknown>,
    runId: string,
    parentRunId?: string,
    _tags?: string[],
    _metadata?: Record<string, unknown>,
    _runType?: string,
    name?: string,
  ): Promise<void> {
    if (parentRunId) this.runParents.set(runId, parentRunId);
    if (name) this.nodeNames.set(runId, name);
  }

  override async handleChainEnd(
    _outputs: Record<string, unknown>,
    runId: string,
  ): Promise<void> {
    this.nodeNames.delete(runId);
    this.runParents.delete(runId);
  }

  override async handleChatModelStart(
    llm: Serialized,
    messages: BaseMessage[][],
    runId: string,
    parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    _tags?: string[],
    _metadata?: Record<string, unknown>,
    name?: string,
  ): Promise<void> {
    if (parentRunId) this.runParents.set(runId, parentRunId);

    const kwargs = ((llm as unknown as Record<string, unknown>).kwargs ?? {}) as Record<string, unknown>;
    const modelName =
      (kwargs.model_name as string) ??
      (kwargs.model as string) ??
      (kwargs.modelName as string) ??
      'unknown';

    const serializedMessages = messages.map((batch) =>
      batch.map((m) => m.toDict?.() ?? { role: m.name ?? 'user', content: m.content }),
    );

    this.pendingSteps.set(runId, { startTime: Date.now(), modelName, inputText: serializedMessages, fallbackNodeName: name });
  }

  override async handleLLMStart(
    llm: Serialized,
    messages: string[],
    runId: string,
    parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    _tags?: string[],
    _metadata?: Record<string, unknown>,
    name?: string,
  ): Promise<void> {
    if (parentRunId) this.runParents.set(runId, parentRunId);

    const kwargs = ((llm as unknown as Record<string, unknown>).kwargs ?? {}) as Record<string, unknown>;
    const modelName =
      (kwargs.model_name as string) ??
      (kwargs.model as string) ??
      (kwargs.modelName as string) ??
      'unknown';

    this.pendingSteps.set(runId, { startTime: Date.now(), modelName, inputText: messages, fallbackNodeName: name });
  }

  override async handleLLMEnd(
    output: LLMResult,
    runId: string,
    parentRunId?: string,
  ): Promise<void> {
    const pending = this.pendingSteps.get(runId);
    const latencyMs = pending ? Date.now() - pending.startTime : 0;
    this.pendingSteps.delete(runId);

    let nodeName = 'unknown';
    let currentId: string | undefined = parentRunId;
    while (currentId) {
      if (this.nodeNames.has(currentId)) {
        const n = this.nodeNames.get(currentId)!;
        if (!n.startsWith('Runnable') && !n.startsWith('Chat') && n !== 'LangGraph' && !n.includes('PromptTemplate')) {
          nodeName = n;
          break;
        }
      }
      currentId = this.runParents.get(currentId);
    }

    if (nodeName === 'unknown' && pending?.fallbackNodeName) {
      const fb = pending.fallbackNodeName;
      if (!fb.startsWith('Runnable') && !fb.startsWith('Chat') && fb !== 'LangGraph' && !fb.includes('PromptTemplate')) {
        nodeName = fb;
      }
    }

    const llmOutput = output.llmOutput ?? {};
    const firstGen = output.generations?.[0]?.[0] as any;

    const usage = (
      llmOutput?.tokenUsage ??
      llmOutput?.estimatedTokenUsage ??
      llmOutput?.usage ??
      firstGen?.message?.usage_metadata ??
      firstGen?.message?.response_metadata?.tokenUsage ??
      {}
    ) as Record<string, number>;

    const inputTokens: number = usage.promptTokens ?? usage.input_tokens ?? usage.inputTokens ?? 0;
    const outputTokens: number = usage.completionTokens ?? usage.output_tokens ?? usage.outputTokens ?? 0;

    const responseMetadata = (firstGen?.message?.response_metadata ?? {}) as Record<string, unknown>;
    const pendingModel = pending?.modelName !== 'unknown' ? pending?.modelName : undefined;
    const modelName =
      pendingModel ??
      (responseMetadata.model_name as string) ??
      (responseMetadata.model as string) ??
      (llmOutput.modelName as string) ??
      (llmOutput.model as string) ??
      'unknown';

    let outputText: unknown = null;
    if (firstGen?.message?.content) {
      outputText = firstGen.message.content;
    } else if (firstGen?.text) {
      outputText = firstGen.text;
    } else if (firstGen?.message?.toDict) {
      outputText = firstGen.message.toDict();
    } else {
      outputText = firstGen ? JSON.parse(JSON.stringify(firstGen)) : null;
    }

    await this.traceProvider.saveStep({
      runId: this.traceRunId,
      nodeName,
      modelName,
      inputTokens,
      outputTokens,
      inputText: pending?.inputText ?? null,
      outputText,
      latencyMs,
    });
  }

  override async handleLLMError(_err: Error, runId: string): Promise<void> {
    this.pendingSteps.delete(runId);
  }
}
