import { truncateHead, truncateTail } from '@earendil-works/pi-coding-agent';

import { resolveContextLimit, standardizePath } from '@pi-code/shared/utilities/common';
import { wrapCodeBlock } from '@pi-code/shared/utilities/markdown';

export interface DiffFile {
  readonly relativePath: string;
  readonly isUntracked: boolean;
}

const CONTEXT_SAFETY_RATIO = 0.8;
const CHARS_PER_TOKEN = 3;
const DEFAULT_OUTPUT_RESERVE = 1024;
const MIN_OUTPUT_RESERVE = 256;
const MAX_OUTPUT_RESERVE = 2048;
const MIN_DIFF_CHARS = 4000;
const HEAD_SHARE = 0.7;
const GIT_CONTEXT_HEADING = '## Git Context';
const TRUNCATION_MARKER = '\n... [diff truncated to fit the model context window] ...\n';

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function resolveDiffCharBudget(contextWindow: number | undefined, basePromptTokens: number, maxOutputTokens: number | undefined): number {
  const contextLimit = resolveContextLimit(contextWindow);
  const outputReserve = Math.min(MAX_OUTPUT_RESERVE, Math.max(MIN_OUTPUT_RESERVE, maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE));
  const usableTokens = Math.floor(contextLimit * CONTEXT_SAFETY_RATIO) - outputReserve - basePromptTokens;
  const floor = Math.min(MIN_DIFF_CHARS, Math.floor(contextLimit * CHARS_PER_TOKEN * 0.5));
  return Math.max(floor, Math.floor(usableTokens * CHARS_PER_TOKEN));
}

export function formatChangedFiles(files: readonly DiffFile[], useStaged: boolean): string {
  if (files.length === 0) return '';

  const lines = files.map((file) => {
    const status = file.isUntracked ? 'untracked' : useStaged ? 'staged' : 'modified';
    return `- ${standardizePath(file.relativePath)} (${status})`;
  });
  return `## Changed Files\n\n${lines.join('\n')}`;
}

function truncateDiff(diff: string, maxChars: number): string {
  const headBudget = Math.max(1, Math.floor(maxChars * HEAD_SHARE));
  const head = truncateHead(diff, { maxBytes: headBudget, maxLines: Number.MAX_SAFE_INTEGER });
  if (!head.truncated) return diff;

  const tailBudget = Math.max(1, maxChars - headBudget - byteLength(TRUNCATION_MARKER));
  const tail = truncateTail(diff, { maxBytes: tailBudget, maxLines: Number.MAX_SAFE_INTEGER });
  return `${head.content}${TRUNCATION_MARKER}${tail.content}`.trim();
}

export function buildGitContext(diff: string, files: readonly DiffFile[], useStaged: boolean, maxChars: number): string {
  const fileList = formatChangedFiles(files, useStaged);
  const overhead = byteLength(GIT_CONTEXT_HEADING) + 2 + (fileList ? byteLength(fileList) + 4 : 2);
  const body = truncateDiff(diff, Math.max(1, maxChars - overhead));
  const fenced = wrapCodeBlock(body, 'diff');

  return fileList ? `${GIT_CONTEXT_HEADING}\n\n${fileList}\n\n${fenced}` : `${GIT_CONTEXT_HEADING}\n\n${fenced}`;
}
