import { clampThinkingLevel, contentText } from '@earendil-works/pi-ai';

import { getDefaultModelSelection } from '@pi-code/extension/core/settings';
import { createAgentResources } from '@pi-code/extension/structures/agent-runtime/resource';
import { logger } from '@pi-code/shared/core/logger';
import { extractCodeBlock } from '@pi-code/shared/utilities/markdown';

import type { Api, Model, ThinkingLevel } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { ModelSelection } from '@pi-code/shared/core/protocol';
import type { ModelThinkingLevel } from '@pi-code/shared/core/types';

function resolveModel(runtime: ModelRuntime, selection: Partial<ModelSelection> | undefined) {
  return selection?.provider && selection.id ? runtime.getModel(selection.provider, selection.id) : undefined;
}

function resolveReasoning(model: Model<Api>, level: ModelThinkingLevel | undefined): ThinkingLevel | undefined {
  const clamped = level ? clampThinkingLevel(model, level) : 'off';
  return clamped === 'off' ? undefined : clamped;
}

export async function resolveCompletionTarget(cwd: string, preferredModel?: ModelSelection): Promise<{ runtime: ModelRuntime; model: Model<Api> }> {
  const runtime = (await createAgentResources(cwd)).modelRuntime;
  // Reading the default model reloads the agent settings, so only pay for it
  // when the preferred selection does not name a model this runtime knows.
  const model =
    resolveModel(runtime, preferredModel) ?? resolveModel(runtime, await getDefaultModelSelection(cwd)) ?? runtime.getAvailableSnapshot()[0];
  if (!model) {
    throw new Error('No model configured or available. Please configure your model settings in pi-agent.');
  }
  return { runtime, model };
}

export async function completeWithModel(
  runtime: ModelRuntime,
  model: Model<Api>,
  prompt: string,
  signal?: AbortSignal,
  preferredThinkingLevel?: ModelThinkingLevel,
): Promise<string> {
  const reasoning = resolveReasoning(model, preferredThinkingLevel);
  logger.debug(`Sending completion request to backend${reasoning ? ` with reasoning ${reasoning}` : ''}...`);
  const response = await runtime.completeSimple(
    model,
    { messages: [{ role: 'user' as const, content: prompt, timestamp: Date.now() }] },
    { signal, reasoning },
  );
  logger.debug('Completion response received successfully.');

  const primaryText = contentText(response.content).trim();
  const text = primaryText
    ? primaryText
    : response.content
        .filter((block) => block.type === 'thinking')
        .map((block) => block.thinking)
        .join('\n');

  return extractCodeBlock(text);
}

export async function completeAndExtract(
  cwd: string,
  prompt: string,
  signal?: AbortSignal,
  preferredModel?: ModelSelection,
  preferredThinkingLevel?: ModelThinkingLevel,
): Promise<string> {
  const { runtime, model } = await resolveCompletionTarget(cwd, preferredModel);
  return completeWithModel(runtime, model, prompt, signal, preferredThinkingLevel);
}
