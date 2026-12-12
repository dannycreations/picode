import { formatThrownValue } from '@earendil-works/pi-ai';
import { resolvePath, withFileMutationQueue } from '@earendil-works/pi-coding-agent';

import { parseAttachments } from '@pi-code/extension/utilities/codec';

import type { AgentToolResult, AgentToolUpdateCallback } from '@earendil-works/pi-coding-agent';
import type { Attachment } from '@pi-code/shared/core/types';

type EmptyDetails = Record<string, never>;

export function toolResult<T = EmptyDetails>(text: string, details: T = {} as T, attachments?: readonly Attachment[]): AgentToolResult<T> {
  return { content: [{ type: 'text', text }, ...parseAttachments(attachments)], details };
}

export function toolError<T = EmptyDetails>(text: string, details: T = {} as T): AgentToolResult<T> {
  return { content: [{ type: 'text', text }], details, isError: true };
}

export function toolErrorFrom<T = EmptyDetails>(err: unknown, action: string): AgentToolResult<T> {
  return toolError<T>(`Error ${action}: ${formatThrownValue(err)}`);
}

export async function runTool<T>(
  onUpdate: AgentToolUpdateCallback<T> | undefined,
  action: string,
  body: () => Promise<AgentToolResult<T>>,
): Promise<AgentToolResult<T>> {
  let result: AgentToolResult<T>;
  try {
    result = await body();
  } catch (err) {
    result = toolErrorFrom(err, action);
  }
  onUpdate?.(result);
  return result;
}

export async function runFileMutation(
  cwd: string,
  rawPath: string,
  action: string,
  signal: AbortSignal | undefined,
  onUpdate: AgentToolUpdateCallback | undefined,
  mutate: (resolvedPath: string) => Promise<AgentToolResult>,
): Promise<AgentToolResult> {
  return runTool(onUpdate, action, async (): Promise<AgentToolResult> => {
    const resolvedPath = resolvePath(rawPath, cwd);
    return withFileMutationQueue(resolvedPath, async () =>
      signal?.aborted ? toolError(`Action cancelled before it started: ${action}.`) : mutate(resolvedPath),
    );
  });
}
