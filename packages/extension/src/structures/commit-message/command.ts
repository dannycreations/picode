import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate';
import { commands, Disposable, ProgressLocation, window } from 'vscode';

import { COMMIT_MESSAGE_PROMPT } from '@pi-code/extension/core/prompt';
import { readModelSelection, readThinkingLevel } from '@pi-code/extension/core/settings';
import { completeWithModel, resolveCompletionTarget } from '@pi-code/extension/structures/agent-runtime/helpers/complete';
import { buildGitContext, getGitChanges, getGitDiffContext, resolveDiffByteBudget } from '@pi-code/extension/structures/commit-message/git';
import { getGitRepository } from '@pi-code/extension/utilities/git';
import { getWorkspaceUri, reportError } from '@pi-code/extension/utilities/vscode';
import { COMMAND_IDS } from '@pi-code/shared/core/constants';
import { logger } from '@pi-code/shared/core/logger';
import { setBounded } from '@pi-code/shared/utilities/common';
import { wrapCodeBlock } from '@pi-code/shared/utilities/markdown';

import type { Uri } from 'vscode';
import type { ResolvedGitChange } from '@pi-code/extension/structures/commit-message/git';
import type { Repository } from '@pi-code/extension/types/git';

interface ScmRequest {
  readonly rootUri?: Uri;
}

const REGENERATION_MEMORY_LIMIT = 8;
const activeGenerations = new Map<string, AbortController>();
const regenerationMemory = new Map<string, { userContext: string; lastGenerated: string | undefined }>();

function setGeneratingContext(generating: boolean): void {
  void Promise.resolve(commands.executeCommand('setContext', COMMAND_IDS.commitMessageGenerating, generating)).catch((err) =>
    logger.warn('Failed to update the commit message generating context:', err),
  );
}

function resolveRootUri(scmRequest?: ScmRequest): Uri | undefined {
  if (scmRequest?.rootUri) {
    logger.debug(`Root URI provided by SCM context: ${scmRequest.rootUri.fsPath}`);
    return scmRequest.rootUri;
  }

  const uri = getWorkspaceUri();
  if (!uri) {
    logger.debug('No active workspace folders found.');
    return undefined;
  }

  logger.debug(`Root URI resolved from active workspace folders: ${uri.fsPath}`);
  return uri;
}

function buildPrompt(gitContext: string, userContext: string, rejectedMessage: string): string {
  const sections = [COMMIT_MESSAGE_PROMPT.trim()];

  if (userContext.trim()) {
    sections.push(`## User-Provided Context\n\n${wrapCodeBlock(userContext, 'markdown')}`);
  }
  if (rejectedMessage.trim()) {
    sections.push(
      '## Rejected Commit Message',
      `Previously generated commit message (which was not accepted):\n\n${wrapCodeBlock(rejectedMessage, 'markdown')}`,
      'Please generate a new, different commit message that follows the same requirements.',
    );
  }
  sections.push(gitContext);

  return sections.join('\n\n').trim();
}

function resolveRegeneration(cwd: string, userMessage: string): { userContext: string; rejectedMessage: string } {
  const record = regenerationMemory.get(cwd);
  const previousGenerated = record?.lastGenerated;
  const isRegeneration = Boolean(previousGenerated && userMessage.trim() === previousGenerated.trim());

  if (!isRegeneration) {
    setBounded(regenerationMemory, cwd, { userContext: userMessage, lastGenerated: undefined }, REGENERATION_MEMORY_LIMIT);
    return { userContext: userMessage, rejectedMessage: '' };
  }

  // Re-running while the input box still holds the previous suggestion means the
  // user rejected it, so feed it back as a negative example with the instruction.
  logger.debug('Input box value matches previously generated message. Treating as a re-generation.');
  return {
    userContext: record?.userContext ?? '',
    rejectedMessage: previousGenerated ?? '',
  };
}

async function generateAndApply(
  repo: Repository,
  changes: ResolvedGitChange[],
  useStaged: boolean,
  userContext: string,
  rejectedMessage: string,
  signal: AbortSignal,
): Promise<void> {
  const cwd = repo.rootUri.fsPath;
  // Budget the diff against the very model that will answer, so a large change
  // set can never push the one-shot prompt past its context window. Resolve
  // that model once and complete with it directly.
  const { runtime, model } = await resolveCompletionTarget(cwd, readModelSelection('commitMessageModel'));
  const basePromptTokens = estimateTextTokens(buildPrompt('', userContext, rejectedMessage));
  const diffByteBudget = resolveDiffByteBudget(model.contextWindow, basePromptTokens, model.maxTokens);
  logger.debug(`Resolved diff context budget (bytes: ${diffByteBudget}).`);

  logger.debug('Generating diff and repo context...');
  const diff = await getGitDiffContext(repo, changes, useStaged);
  logger.debug(`Generated diff context (character length: ${diff.length})`);

  const gitContext = buildGitContext(diff, changes, useStaged, diffByteBudget);
  const prompt = buildPrompt(gitContext, userContext, rejectedMessage);
  logger.debug(`Fully assembled prompt (character length: ${prompt.length})`);

  const cleanMessage = await completeWithModel(runtime, model, prompt, signal, readThinkingLevel('commitMessageThinkingLevel'));
  logger.debug(`Extracted commit message: ${cleanMessage}`);
  if (signal.aborted) {
    throw new Error('Commit message generation cancelled.');
  }
  if (!cleanMessage) {
    throw new Error('Empty response received from model.');
  }

  repo.inputBox.value = cleanMessage;
  setBounded(regenerationMemory, cwd, { userContext, lastGenerated: cleanMessage }, REGENERATION_MEMORY_LIMIT);
  logger.info('Updated inputBox value successfully.');
}

export function registerCommitMessageCommands(): Disposable {
  const generateCommand = commands.registerCommand(COMMAND_IDS.generateCommitMessage, async (scmRequest?: ScmRequest) => {
    logger.info('Generate Commit Message command triggered.');
    let controller: AbortController | undefined;
    let cwd = '';
    try {
      const repo = await getGitRepository(resolveRootUri(scmRequest));
      if (!repo) {
        logger.debug('Git repository resolution failed: no Git repository found.');
        window.showErrorMessage('No Git repository found.');
        return;
      }
      logger.debug(`Git repository resolved successfully: ${repo.rootUri.fsPath}`);

      cwd = repo.rootUri.fsPath;

      if (activeGenerations.has(cwd)) {
        logger.debug(`Already generating commit message for repository: ${cwd}. Ignoring duplicate request.`);
        return;
      }

      const abortController = new AbortController();
      controller = abortController;
      activeGenerations.set(cwd, abortController);
      setGeneratingContext(true);

      logger.debug(`Scanning git changes in directory: ${cwd}`);
      const { changes, useStaged } = await getGitChanges(repo);
      logger.debug(`Found ${changes.length} change file(s). Staged changes used: ${useStaged}`);
      if (changes.length === 0) {
        logger.debug('No changes to process. Exiting.');
        window.showInformationMessage('No changes found to commit.');
        return;
      }

      // Re-running the command while the input box still holds the previous
      // suggestion means the user rejected it, so feed it back as a negative
      // example along with the instruction that produced it.
      const userMessage = repo.inputBox.value;
      const { userContext, rejectedMessage } = resolveRegeneration(cwd, userMessage);

      await window.withProgress(
        {
          location: ProgressLocation.SourceControl,
          title: 'Generating commit message with Pi...',
          cancellable: true,
        },
        (_progress, token) => {
          token.onCancellationRequested(() => abortController.abort());
          return generateAndApply(repo, changes, useStaged, userContext, rejectedMessage, abortController.signal);
        },
      );
    } catch (error) {
      if (controller?.signal.aborted) {
        logger.info('Commit message generation cancelled.');
        window.showInformationMessage('Commit message generation cancelled.');
      } else {
        reportError('Failed to generate commit message', error);
      }
    } finally {
      if (controller) {
        activeGenerations.delete(cwd);
        setGeneratingContext(activeGenerations.size > 0);
      }
    }
  });

  const cancelCommand = commands.registerCommand(COMMAND_IDS.cancelGenerateCommitMessage, (scmRequest?: ScmRequest) => {
    logger.info('Cancel Commit Message Generation command triggered.');
    const cwd = resolveRootUri(scmRequest)?.fsPath;
    const controller = cwd ? activeGenerations.get(cwd) : undefined;
    // The menu may resolve a repo other than the one generating, so fall back
    // to every active generation instead of leaving the stop button inert.
    const targets = controller ? [controller] : [...activeGenerations.values()];
    if (targets.length === 0) {
      logger.debug('No active commit message generation to cancel.');
      return;
    }
    for (const target of targets) {
      target.abort();
    }
  });

  return Disposable.from(generateCommand, cancelCommand);
}
