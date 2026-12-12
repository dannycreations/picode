import { execFile } from 'node:child_process';
import { formatThrownValue } from '@earendil-works/pi-ai';
import { extensions } from 'vscode';

import { truncateAndRender } from '@pi-code/extension/utilities/truncate';
import { COMMIT_HASH_PATTERN, SHORT_HASH_LENGTH, WORKING_CHANGES_TAG } from '@pi-code/shared/core/constants';
import { logger } from '@pi-code/shared/core/logger';
import { containsIgnoreCase } from '@pi-code/shared/utilities/common';

import type { Uri } from 'vscode';
import type { API, GitExtension, Repository } from '@pi-code/extension/types/git';
import type { OutputLimits } from '@pi-code/extension/utilities/truncate';
import type { CommitItem } from '@pi-code/shared/core/protocol';

// The VS Code git extension reports untracked files with status 7.
export const GIT_STATUS_UNTRACKED = 7;

async function getGitApi(): Promise<API | null> {
  const gitExtension = extensions.getExtension<GitExtension>('vscode.git');
  if (!gitExtension) {
    return null;
  }

  let gitExports: GitExtension | undefined;
  try {
    gitExports = gitExtension.isActive ? gitExtension.exports : await gitExtension.activate();
  } catch (err) {
    logger.warn('Git extension failed to activate; git features are disabled.', err);
    return null;
  }
  if (!gitExports?.enabled) {
    return null;
  }

  try {
    return gitExports.getAPI(1);
  } catch (err) {
    logger.warn('Git API is unavailable; git features are disabled.', err);
    return null;
  }
}

export async function getGitRoot(cwd: string): Promise<string | null> {
  try {
    const root = await execGit(cwd, ['rev-parse', '--show-toplevel']);
    const trimmed = root.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export async function getGitRepository(uri?: Uri): Promise<Repository | null> {
  const api = await getGitApi();
  if (!api) {
    return null;
  }

  if (uri) {
    const repo = api.getRepository(uri);
    if (repo) {
      return repo;
    }
  }

  return api.repositories[0] ?? null;
}

export async function getIgnoredPaths(repo: Repository, absolutePaths: readonly string[]): Promise<Set<string>> {
  if (absolutePaths.length === 0) {
    return new Set();
  }
  try {
    return await repo.checkIgnore([...absolutePaths]);
  } catch (err) {
    logger.debug('git check-ignore failed; treating all paths as tracked:', err);
    return new Set();
  }
}

const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;

interface GitCommandOptions {
  readonly maxBuffer?: number;
  readonly timeoutMs?: number;
  readonly env?: NodeJS.ProcessEnv;
}

export function execGit(cwd: string, args: readonly string[], options: GitCommandOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...args],
      {
        cwd,
        encoding: 'utf-8',
        maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        env: options.env,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve(stdout);
          return;
        }
        // A failed command still produced output, and the caller usually wants
        // to show it, so the captured streams travel with the error.
        const failure = err as Error & { stdout?: string; stderr?: string };
        failure.stdout = stdout;
        failure.stderr = stderr;
        reject(failure);
      },
    );
  });
}

const COMMIT_SEARCH_WINDOW = 50;
const COMMIT_RESULT_CAP = 10;
// One commit per five lines: hash, short hash, author, date, subject.
const LOG_ARGUMENTS = ['--date=short', '--format=%H%n%h%n%an%n%ad%n%s'] as const;

export function parseGitLog(output: string): CommitItem[] {
  const lines = output.split('\n').map((line) => line.trim());
  const commits: CommitItem[] = [];

  for (let at = 0; at <= lines.length - 5; at += 5) {
    const [hash, shortHash, author, date, subject] = lines.slice(at, at + 5);
    if (!hash) break;
    commits.push({ hash, shortHash, subject, author: author || undefined, date: date || undefined });
  }
  return commits;
}

export function matchCommits(commits: readonly CommitItem[], query: string): CommitItem[] {
  const needle = query.trim().toLowerCase();
  const matched = commits.filter(
    (commit) =>
      needle.length === 0 ||
      commit.hash.toLowerCase().startsWith(needle) ||
      containsIgnoreCase(commit.subject, needle) ||
      containsIgnoreCase(commit.author ?? '', needle),
  );

  const results = matched.slice(0, COMMIT_RESULT_CAP);
  if (results.length > 0 || !COMMIT_HASH_PATTERN.test(needle)) return results;

  // A hash outside the recent window still gets an entry: `git show` resolves
  // it at expansion time even though the log listing cannot.
  return [{ hash: needle, shortHash: needle.slice(0, SHORT_HASH_LENGTH), subject: needle }];
}

export async function searchCommits(query: string, cwd: string): Promise<CommitItem[]> {
  try {
    // `git log` finds the repository from any subdirectory, so no root
    // lookup (and its extra process) is needed before listing commits.
    const output = await execGit(cwd, ['log', `--max-count=${COMMIT_SEARCH_WINDOW}`, ...LOG_ARGUMENTS]);
    return matchCommits(parseGitLog(output), query);
  } catch (err) {
    // An empty list is what the picker renders either way, so the reason has to
    // come from the log or "no commits" and "git failed" look identical.
    logger.warn('Commit search failed:', err);
    return [];
  }
}

async function commitBody(token: string, root: string, limits: OutputLimits): Promise<string> {
  const show = await execGit(root, ['show', '--no-color', '--stat', '--patch', token]);
  return truncateAndRender(show, limits).trim();
}

async function workingChangesBody(root: string, limits: OutputLimits): Promise<string> {
  // The two reads are independent; a failed diff must not hide a useful status.
  const [status, diff] = await Promise.all([
    execGit(root, ['status', '--short']),
    execGit(root, ['diff', '--no-color', 'HEAD']).catch((err) => `Unavailable: ${formatThrownValue(err)}`),
  ]);
  return ['Status:', '', status.trim() || '(clean)', '', 'Diff vs HEAD:', '', truncateAndRender(diff, limits).trim() || '(no diff)'].join('\n');
}

export async function resolveCommitTag(token: string, cwd: string, limits: OutputLimits): Promise<string | null> {
  const isWorkingChanges = token === WORKING_CHANGES_TAG;
  if (!isWorkingChanges && !COMMIT_HASH_PATTERN.test(token)) return null;

  const header = isWorkingChanges ? '## Working Changes' : `## Commit: ${token}`;
  const root = await getGitRoot(cwd);
  if (!root) return `${header}\n\nUnavailable: no git repository found.`;

  try {
    const body = isWorkingChanges ? await workingChangesBody(root, limits) : await commitBody(token, root, limits);
    return `${header}\n\n${body}`;
  } catch (err) {
    return `${header}\n\nUnavailable: ${formatThrownValue(err)}`;
  }
}
