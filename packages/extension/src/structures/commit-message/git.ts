import { formatThrownValue } from '@earendil-works/pi-ai';
import { generateUnifiedPatch, truncateHead, truncateTail } from '@earendil-works/pi-coding-agent';
import { Uri, workspace } from 'vscode';

import { isBinaryFile } from '@pi-code/extension/utilities/fs';
import { GIT_STATUS_UNTRACKED } from '@pi-code/extension/utilities/git';
import { toRelativePath } from '@pi-code/extension/utilities/vscode';
import { resolveContextLimit, standardizePath } from '@pi-code/shared/utilities/common';
import { wrapCodeBlock } from '@pi-code/shared/utilities/markdown';

import type { Change, Repository } from '@pi-code/extension/types/git';

type DiffFile = Pick<ResolvedGitChange, 'relativePath' | 'isUntracked'>;

export interface ResolvedGitChange {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly isUntracked: boolean;
}

function mapChange(change: Change): ResolvedGitChange {
  return {
    relativePath: toRelativePath(change.uri),
    absolutePath: change.uri.fsPath,
    isUntracked: change.status === GIT_STATUS_UNTRACKED,
  };
}

export async function getGitChanges(repo: Repository): Promise<{ changes: ResolvedGitChange[]; useStaged: boolean }> {
  // Refresh before reading so we don't act on stale async state.
  await repo.status();

  const stagedChanges = repo.state.indexChanges.map(mapChange);

  if (stagedChanges.length > 0) {
    return { changes: stagedChanges, useStaged: true };
  }

  const unstagedChanges = [...repo.state.workingTreeChanges, ...repo.state.untrackedChanges].map(mapChange);
  return { changes: unstagedChanges, useStaged: false };
}

async function buildUntrackedPatch(file: ResolvedGitChange): Promise<string> {
  if (await isBinaryFile(file.absolutePath)) {
    return `\nBinary file ${standardizePath(file.relativePath)} is untracked\n`;
  }

  const bytes = await workspace.fs.readFile(Uri.file(file.absolutePath));
  const content = new TextDecoder().decode(bytes);
  return `\n${generateUnifiedPatch(file.relativePath, '', content)}\n`;
}

export async function getGitDiffContext(repo: Repository, changes: ResolvedGitChange[], useStaged: boolean): Promise<string> {
  let diffContext = '';

  try {
    diffContext += await repo.diff(useStaged);
  } catch (err) {
    diffContext += `Error generating diff for changed files: ${formatThrownValue(err)}\n`;
  }

  // Untracked files are independent reads: fetch them in parallel instead of
  // one at a time so the cost scales with the slowest file, not their sum.
  const untracked = changes.filter((c) => c.isUntracked);
  if (untracked.length > 0) {
    const patches = await Promise.all(
      untracked.map((file) =>
        buildUntrackedPatch(file).catch((err) => `\nError reading untracked file ${standardizePath(file.relativePath)}: ${formatThrownValue(err)}\n`),
      ),
    );
    diffContext += patches.join('');
  }

  return diffContext;
}

const CONTEXT_SAFETY_RATIO = 0.8;
const BYTES_PER_TOKEN = 3;
const DEFAULT_OUTPUT_RESERVE = 1024;
const MIN_OUTPUT_RESERVE = 256;
const MAX_OUTPUT_RESERVE = 2048;
const MIN_DIFF_BYTES = 4000;
const HEAD_SHARE = 0.7;
const GIT_CONTEXT_HEADING = '## Git Context';
const TRUNCATION_MARKER = '\n... [diff truncated to fit the model context window] ...\n';

const textEncoder = new TextEncoder();

function byteLength(text: string): number {
  return textEncoder.encode(text).length;
}

export function resolveDiffByteBudget(contextWindow: number | undefined, basePromptTokens: number, maxOutputTokens: number | undefined): number {
  const contextLimit = resolveContextLimit(contextWindow);
  const outputReserve = Math.min(MAX_OUTPUT_RESERVE, Math.max(MIN_OUTPUT_RESERVE, maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE));
  const usableTokens = Math.floor(contextLimit * CONTEXT_SAFETY_RATIO) - outputReserve - basePromptTokens;
  const floor = Math.min(MIN_DIFF_BYTES, Math.floor(contextLimit * BYTES_PER_TOKEN * 0.5));
  return Math.max(floor, Math.floor(usableTokens * BYTES_PER_TOKEN));
}

export function formatChangedFiles(files: readonly DiffFile[], useStaged: boolean): string {
  if (files.length === 0) return '';

  const lines = files.map((file) => {
    const status = file.isUntracked ? 'untracked' : useStaged ? 'staged' : 'modified';
    return `- ${standardizePath(file.relativePath)} (${status})`;
  });
  return `## Changed Files\n\n${lines.join('\n')}`;
}

function truncateDiff(diff: string, maxBytes: number): string {
  const headBudget = Math.max(1, Math.floor(maxBytes * HEAD_SHARE));
  const head = truncateHead(diff, { maxBytes: headBudget, maxLines: Number.MAX_SAFE_INTEGER });
  if (!head.truncated) return diff;

  const tailBudget = Math.max(1, maxBytes - headBudget - byteLength(TRUNCATION_MARKER));
  const tail = truncateTail(diff, { maxBytes: tailBudget, maxLines: Number.MAX_SAFE_INTEGER });
  return `${head.content}${TRUNCATION_MARKER}${tail.content}`.trim();
}

export function buildGitContext(diff: string, files: readonly DiffFile[], useStaged: boolean, maxBytes: number): string {
  const fileList = formatChangedFiles(files, useStaged);
  const overhead = byteLength(GIT_CONTEXT_HEADING) + 2 + (fileList ? byteLength(fileList) + 4 : 2);
  const body = truncateDiff(diff, Math.max(1, maxBytes - overhead));
  const fenced = wrapCodeBlock(body, 'diff');

  return fileList ? `${GIT_CONTEXT_HEADING}\n\n${fileList}\n\n${fenced}` : `${GIT_CONTEXT_HEADING}\n\n${fenced}`;
}
