import type { AssistantChatMessage, ChatMessage, ReadFileSection, ToolResultDetails, ToolStatus } from '@pi-code/shared/core/types';
import type { TodoItem } from '@pi-code/shared/utilities/todo';

export const BYTES_PER_KILOBYTE = 1024;
export const DEFAULT_CONTEXT_LIMIT = 200_000;

export const pathCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function normalizeSeparators(path: string): string {
  return path.includes('\\') ? path.replace(/\\/g, '/') : path;
}

export function standardizePath(path: string): string {
  const normalized = normalizeSeparators(path);
  return normalized.replace(/^([a-z]):\//i, (_, drive: string) => `/${drive.toLowerCase()}/`);
}

export function isWindowsAbsolutePath(path: string): boolean {
  return /^[a-z]:\//i.test(path);
}

export function relativeToWorkspace(path: string, root: string): string {
  const normPath = normalizeSeparators(path);
  const normRoot = normalizeSeparators(root).replace(/\/+$/, '');
  if (normRoot === '') return normPath;

  const rootWithSlash = `${normRoot}/`;
  const inside = isWindowsAbsolutePath(normRoot)
    ? normPath.length >= rootWithSlash.length && normPath.slice(0, rootWithSlash.length).toLowerCase() === rootWithSlash.toLowerCase()
    : normPath.startsWith(rootWithSlash);

  return inside ? normPath.slice(rootWithSlash.length) : normPath;
}

export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasVisibleText(text: string | undefined): boolean {
  return !!text && /\S/.test(text);
}

export function hasVisibleOutput(message: AssistantChatMessage): boolean {
  return hasVisibleText(message.text) || hasVisibleText(message.reasoning);
}

export function findReplaceableFailedRequest(messages: readonly ChatMessage[]): number | undefined {
  let chainStart: number | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    // A queued reply waits at the bottom of the transcript and belongs to no
    // turn, so it does not end the chain of failed attempts.
    if (message.sender === 'queue') continue;
    if (message.sender === 'assistant' && !hasVisibleOutput(message)) continue;
    if (message.sender === 'api_request' && message.toolStatus === 'denied') {
      chainStart = index;
      continue;
    }
    break;
  }
  return chainStart;
}

export function resolveContextLimit(contextWindow: number | undefined): number {
  return contextWindow ?? DEFAULT_CONTEXT_LIMIT;
}

export function setBounded<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): void {
  if (!cache.has(key) && cache.size >= limit) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

function scanOccurrences(haystack: string, needle: string, caseSensitive: boolean, visit: (index: number) => void): void {
  if (needle === '') return;

  const pattern = new RegExp(escapeRegExp(needle), caseSensitive ? 'g' : 'gi');
  let match = pattern.exec(haystack);
  while (match !== null) {
    visit(match.index);
    match = pattern.exec(haystack);
  }
}

export function countOccurrences(haystack: string, needle: string, caseSensitive = false): number {
  let count = 0;
  scanOccurrences(haystack, needle, caseSensitive, () => {
    count++;
  });
  return count;
}

export function containsIgnoreCase(haystack: string, needle: string): boolean {
  if (needle === '') return true;

  return new RegExp(escapeRegExp(needle), 'i').test(haystack);
}

interface OccurrenceSegment {
  readonly text: string;
  readonly matchIndex: number | null;
}

export function splitOnOccurrences(text: string, needle: string): OccurrenceSegment[] {
  const positions: number[] = [];
  scanOccurrences(text, needle, false, (index) => positions.push(index));
  if (positions.length === 0) return [{ text, matchIndex: null }];

  const segments: OccurrenceSegment[] = [];
  let cursor = 0;
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index];
    if (position > cursor) {
      segments.push({ text: text.slice(cursor, position), matchIndex: null });
    }
    segments.push({ text: text.slice(position, position + needle.length), matchIndex: index });
    cursor = position + needle.length;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matchIndex: null });
  }
  return segments;
}

export function formatCost(cost: number): string {
  return `$${cost.toFixed(4)}`;
}

export function elapsedSeconds(start: number, end: number = Date.now()): number {
  return Math.max(0, Math.round((end - start) / 1000));
}

interface ToolResultFields {
  readonly toolStatus: ToolStatus;
  readonly exitCode?: number | null;
  readonly diff?: string;
  readonly duration?: number;
  readonly todos?: TodoItem[];
  readonly files?: ReadonlyArray<ReadFileSection>;
  readonly subtitle?: string;
  readonly errorMessage?: string;
}

export function toolResultFields(
  input: ToolResultDetails & {
    readonly isError?: boolean;
    readonly resultText?: string;
    readonly priorExitCode?: number | null;
    readonly startedAt?: number;
    readonly finishedAt?: number;
  },
): ToolResultFields {
  const elapsed =
    input.duration ??
    (input.startedAt !== undefined && input.finishedAt !== undefined ? elapsedSeconds(input.startedAt, input.finishedAt) : undefined);
  return {
    toolStatus: input.cancelled ? 'cancelled' : input.isError ? 'denied' : 'completed',
    exitCode: input.exitCode ?? input.priorExitCode,
    diff: input.diff ?? input.resultText,
    duration: elapsed,
    todos: input.todos,
    files: input.files,
    subtitle: input.subtitle,
    errorMessage: input.isError ? (input.resultText ?? '') : undefined,
  };
}
