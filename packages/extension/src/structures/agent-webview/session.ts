import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { contentText, getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { getAgentDir, SessionManager } from '@earendil-works/pi-coding-agent';
import { FileType, Uri, window, workspace } from 'vscode';

import { getDefaultModelSelection, getSettingsManager, readAppSettings, readEnvLevel } from '@pi-code/extension/core/settings';
import { createAgentResources } from '@pi-code/extension/structures/agent-runtime/resource';
import { collectCommands } from '@pi-code/extension/structures/chat-command/invocation';
import { convertSessionEntries, loadSessionTranscript } from '@pi-code/extension/structures/chat-session/session';
import { mapConcurrent } from '@pi-code/extension/utilities/concurrency';
import { streamLines } from '@pi-code/extension/utilities/fs';
import { logger } from '@pi-code/shared/core/logger';
import { resolveContextLimit } from '@pi-code/shared/utilities/common';

import type { Api, Model, TextContent } from '@earendil-works/pi-ai';
import type { AgentSessionServices, ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { ExtensionToWebviewMessage, HistoryItem, HistoryScope, ModelItem, ModelSelection } from '@pi-code/shared/core/protocol';
import type { ChatMessage, StatsData } from '@pi-code/shared/core/types';

type SessionInitData = Extract<ExtensionToWebviewMessage, { type: 'init_data' }>['payload'];

const ARCHIVES_DIR_NAME = 'archives';
const SESSIONS_DIR_NAME = 'sessions';

export const SESSION_FILE_UNAVAILABLE = 'The session file for this task is not available yet.';

const MAX_PREVIEW_LINES = 2000;
const HISTORY_DIR_BATCH = 24;
const HISTORY_FILE_BATCH = 48;
const HISTORY_PREVIEW_CHUNK = 12;
const HISTORY_PREVIEW_CONCURRENCY = 6;

const CATALOG_TIMEOUT_MS = 60_000;

function toCatalogItems(modelRuntime: ModelRuntime, models: readonly Model<Api>[]): ModelItem[] {
  const catalog = models.length > 0 ? models : modelRuntime.getModels();
  return catalog.map((model) => ({
    id: model.id,
    name: model.name,
    provider: model.provider,
    contextWindow: model.contextWindow,
    supportsImages: model.input.includes('image'),
    thinkingLevels: getSupportedThinkingLevels(model),
  }));
}

function resolveDefaultModel(models: ModelItem[], preferred: { id?: string; provider?: string }): ModelSelection | undefined {
  if (models.length === 0) return undefined;
  const { id, provider } = preferred;
  if (!id && !provider) return models[0];

  if (id) {
    const sameId = models.filter((model) => model.id === id);
    const exact = provider ? sameId.find((model) => model.provider === provider) : sameId[0];
    if (exact) return exact;
  }

  const sameProvider = provider ? models.find((model) => model.provider === provider) : undefined;
  const fallback = sameProvider ?? models[0];
  if (id || !sameProvider) {
    const wanted = [provider, id].filter(Boolean).join('/');
    logger.warn(`Default model "${wanted}" is not in the catalog; using "${fallback.provider}/${fallback.id}" instead.`);
  }
  return fallback;
}

function parseSessionLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function readSessionPreview(filePath: string, mtime: number): Promise<HistoryItem | null> {
  try {
    let id = '';
    let created = '';
    let firstMessage = '';
    let lines = 0;
    for await (const line of streamLines(filePath)) {
      if (++lines > MAX_PREVIEW_LINES) break;
      const entry = parseSessionLine(line);
      if (!entry) continue;
      if (!id) {
        if (entry['type'] !== 'session' || typeof entry['id'] !== 'string') break;
        id = entry['id'];
        created = typeof entry['timestamp'] === 'string' ? entry['timestamp'] : '';
        continue;
      }
      if (entry['type'] === 'message' && (entry as { message?: { role?: unknown } }).message?.role === 'user') {
        const content = (entry as { message?: { content?: unknown } }).message?.content;
        firstMessage = contentText(content as string | readonly TextContent[]);
        break;
      }
    }
    if (!id) return null;
    let timestamp: number;
    if (mtime > 0) {
      timestamp = mtime;
    } else if (created) {
      timestamp = new Date(created).getTime();
    } else {
      timestamp = Date.now();
    }
    return { id, path: filePath, task: firstMessage || 'Untitled Task', timestamp };
  } catch {
    return null;
  }
}

async function listJsonlFiles(dir: string): Promise<string[]> {
  try {
    const entries = await workspace.fs.readDirectory(Uri.file(dir));
    return entries
      .filter(([, type]) => type === FileType.File || (type & FileType.SymbolicLink) !== 0)
      .map(([name]) => join(dir, name))
      .filter((path) => path.endsWith('.jsonl'));
  } catch {
    return [];
  }
}

function getCurrentSessionDir(cwd: string): string {
  const safePath = `--${resolve(cwd)
    .replace(/^[/\\]/, '')
    .replace(/[/\\:]/g, '-')}--`;
  return join(getAgentDir(), SESSIONS_DIR_NAME, safePath);
}

export function isArchivedPath(path: string): boolean {
  return path.split(sep).includes(ARCHIVES_DIR_NAME);
}

function getCounterpartPath(path: string): { target: string; archived: boolean } {
  const segments = path.split(sep);
  const sourceIdx = segments.findIndex((segment) => segment === SESSIONS_DIR_NAME || segment === ARCHIVES_DIR_NAME);
  if (sourceIdx === -1) {
    throw new Error(`Cannot archive a session outside the ${SESSIONS_DIR_NAME} directory: ${path}`);
  }
  const currentlyArchived = segments[sourceIdx] === ARCHIVES_DIR_NAME;
  segments[sourceIdx] = currentlyArchived ? SESSIONS_DIR_NAME : ARCHIVES_DIR_NAME;
  return { target: segments.join(sep), archived: !currentlyArchived };
}

export async function archiveSession(sourcePath: string): Promise<{ path: string; archived: boolean }> {
  const { target, archived } = getCounterpartPath(sourcePath);
  await workspace.fs.createDirectory(Uri.file(dirname(target)));
  await workspace.fs.rename(Uri.file(sourcePath), Uri.file(target), { overwrite: false });
  return { path: target, archived };
}

export async function getInitData(cwd: string, services: AgentSessionServices): Promise<SessionInitData> {
  const defaultModel = await getDefaultModelSelection(cwd);
  const models = toCatalogItems(services.modelRuntime, services.modelRuntime.getAvailableSnapshot());

  const thinkingLevel = getSettingsManager(cwd).getDefaultThinkingLevel() ?? undefined;

  return {
    models,
    default_model: resolveDefaultModel(models, defaultModel),
    default_thinking_level: thinkingLevel,
    settings: readAppSettings(),
    commands: collectCommands(services.resourceLoader),
    log_level: readEnvLevel(),
  };
}

export async function refreshModelCatalog(modelRuntime: ModelRuntime, force = false): Promise<ModelItem[] | null> {
  try {
    const { errors } = await modelRuntime.refresh({
      force,
      allowNetwork: true,
      signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    });
    for (const [providerId, error] of errors) {
      logger.warn(`Model catalog refresh failed for provider "${providerId}": ${error.message}`);
    }
    return toCatalogItems(modelRuntime, await modelRuntime.getAvailable());
  } catch (error) {
    logger.warn('Dynamic model refresh failed; the model list stays on the local catalog.', error);
    return null;
  }
}

export async function loadSessionDetails(
  sessionPath: string,
  cwd: string,
): Promise<{
  messages: ChatMessage[];
  stats: StatsData;
}> {
  const sessionManager = SessionManager.open(sessionPath);
  const entries = sessionManager.getBranch();

  const modelRuntime = (await createAgentResources(cwd)).modelRuntime;

  // Prefer the provider/model the session actually ran with; the saved id alone
  // is ambiguous when two providers share a model id. The agent settings are
  // only re-read when the session did not record a model.
  const sessionContextModel = sessionManager.buildSessionContext().model;
  const sessionModelId = sessionContextModel?.modelId ?? (await getDefaultModelSelection(cwd)).id;
  const sessionProvider = sessionContextModel?.provider;

  let model: Model<Api> | undefined;
  if (sessionModelId && sessionProvider) {
    model = modelRuntime.getModel(sessionProvider, sessionModelId);
  } else if (sessionModelId) {
    model = modelRuntime.getModels().find((candidate) => candidate.id === sessionModelId);
  }

  return loadSessionTranscript(entries, resolveContextLimit(model?.contextWindow));
}

export async function* streamHistory(cwd: string, scope: HistoryScope): AsyncGenerator<HistoryItem[]> {
  let dirs: string[];
  if (scope === 'current') {
    dirs = [getCurrentSessionDir(cwd)];
  } else {
    const root = scope === 'archives' ? join(getAgentDir(), ARCHIVES_DIR_NAME) : join(getAgentDir(), SESSIONS_DIR_NAME);
    if (!existsSync(root)) return;
    const entries = await workspace.fs.readDirectory(Uri.file(root));
    dirs = entries.filter(([, type]) => type === FileType.Directory || (type & FileType.SymbolicLink) !== 0).map(([name]) => join(root, name));
  }

  for (let dirStart = 0; dirStart < dirs.length; dirStart += HISTORY_DIR_BATCH) {
    const files = (await Promise.all(dirs.slice(dirStart, dirStart + HISTORY_DIR_BATCH).map(listJsonlFiles))).flat();

    for (let fileStart = 0; fileStart < files.length; fileStart += HISTORY_FILE_BATCH) {
      // One cheap stat per file so each batch streams newest-first without
      // reading full contents up front.
      const metas = (
        await mapConcurrent(files.slice(fileStart, fileStart + HISTORY_FILE_BATCH), HISTORY_PREVIEW_CONCURRENCY, undefined, async (path) => {
          try {
            const stat = await workspace.fs.stat(Uri.file(path));
            return { path, mtime: typeof stat.mtime === 'number' ? stat.mtime : 0 };
          } catch {
            return null;
          }
        })
      ).filter((meta): meta is { path: string; mtime: number } => meta !== null);
      metas.sort((a, b) => b.mtime - a.mtime);

      // Previews are the expensive step (a file open and scan per session), so
      // each window is read and yielded on its own. Waiting for every preview
      // before the first yield is what left the history page empty until the
      // last of a thousand sessions had been read.
      for (let metaStart = 0; metaStart < metas.length; metaStart += HISTORY_PREVIEW_CHUNK) {
        const previews = await mapConcurrent(
          metas.slice(metaStart, metaStart + HISTORY_PREVIEW_CHUNK),
          HISTORY_PREVIEW_CONCURRENCY,
          undefined,
          (meta) => readSessionPreview(meta.path, meta.mtime),
        );
        const items = previews.filter((preview): preview is HistoryItem => preview !== null);
        if (items.length > 0) yield items;
      }
    }
  }
}

export async function deleteSessions(paths: string[]): Promise<void> {
  const results = await Promise.allSettled(paths.map((path) => workspace.fs.delete(Uri.file(path), { useTrash: true })));
  // A file that cannot be deleted stays in the history, so the reason has to
  // come from the log.
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      logger.warn(`Failed to delete session "${paths[index]}":`, result.reason);
    }
  });
}

export async function exportSession(sessionPath: string, defaultId?: string): Promise<boolean> {
  let chatMessages: ChatMessage[];
  try {
    chatMessages = convertSessionEntries(SessionManager.open(sessionPath).getBranch());
  } catch {
    window.showWarningMessage(SESSION_FILE_UNAVAILABLE);
    return false;
  }

  const uri = await window.showSaveDialog({
    defaultUri: Uri.file(`pi-code-task-${defaultId || Date.now()}.json`),
    filters: { 'JSON Files': ['json'] },
  });

  if (uri) {
    await workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify(chatMessages, null, 2)));
    return true;
  }
  return false;
}
