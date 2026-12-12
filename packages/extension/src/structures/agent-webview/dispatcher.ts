import { formatThrownValue } from '@earendil-works/pi-ai';
import { Uri, window, workspace } from 'vscode';

import { getSettingsManager, writeAppSettings } from '@pi-code/extension/core/settings';
import { approveApproval, denyApproval } from '@pi-code/extension/structures/agent-runtime/brokers/approval';
import { answerQuestion } from '@pi-code/extension/structures/agent-runtime/brokers/question';
import { abortToolCall } from '@pi-code/extension/structures/agent-runtime/brokers/tool-call';
import { createAgentResources } from '@pi-code/extension/structures/agent-runtime/resource';
import {
  archiveSession,
  deleteSessions,
  exportSession,
  getInitData,
  isArchivedPath,
  loadSessionDetails,
  refreshModelCatalog,
  streamHistory,
} from '@pi-code/extension/structures/agent-webview/session';
import { searchCommits } from '@pi-code/extension/utilities/commit';
import { searchWorkspaceFiles } from '@pi-code/extension/utilities/fs';
import { getWorkspaceCwd, setSelectedWorkspace } from '@pi-code/extension/utilities/vscode';
import { ACTIVE_TASK_ID } from '@pi-code/shared/core/constants';
import { logger } from '@pi-code/shared/core/logger';
import { HISTORY_SCOPES } from '@pi-code/shared/core/protocol';

import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { Runtime } from '@pi-code/extension/structures/agent-runtime/runtime';
import type { WorkspaceService } from '@pi-code/extension/structures/agent-webview/workspace';
import type { ExtensionToWebviewMessage, HistoryItem, HistoryScope, WebviewToExtensionMessage } from '@pi-code/shared/core/protocol';
import type { ChatMessage, StatsData } from '@pi-code/shared/core/types';

export interface MessageHandlerContext {
  readonly runtime: Runtime;
  readonly workspace: WorkspaceService;

  historyEpoch: number;
}

type CommandHandler<T extends WebviewToExtensionMessage['type']> = (
  message: Extract<WebviewToExtensionMessage, { type: T }>,
  context: MessageHandlerContext,
) => unknown;

type HandlerMap = {
  [T in WebviewToExtensionMessage['type']]: CommandHandler<T>;
};

interface TranscriptDetails {
  readonly messages: ChatMessage[];
  readonly stats: StatsData;
}

function postSession(ctx: MessageHandlerContext, id: string, title: string, path: string | undefined, details: TranscriptDetails): void {
  const isArchived = path ? isArchivedPath(path) : false;
  ctx.runtime.postMessage({
    type: 'session_loaded',
    payload: {
      id: id || ACTIVE_TASK_ID,
      title: title || '',
      messages: details.messages,
      path,
      isArchived,
      ...details.stats,
    },
  });
}

async function postHistory(ctx: MessageHandlerContext, scope: HistoryScope, snapshot = false): Promise<void> {
  // Monotonic per-webview counter for history refreshes. The webview applies
  // only the highest epoch per scope, so a stale or out-of-order history_data
  // chunk from an earlier refresh cannot corrupt the list.
  const epoch = ++ctx.historyEpoch;
  const cwd = getWorkspaceCwd();
  const postHistoryData = (items: HistoryItem[]): void => {
    ctx.runtime.postMessage({ type: 'history_data', payload: { scope, epoch, items } });
  };
  try {
    let items: HistoryItem[] | null = snapshot ? [] : null;
    for await (const chunk of streamHistory(cwd, scope)) {
      // A workspace switch mid-stream must not mix sessions across folders.
      if (getWorkspaceCwd() !== cwd) return;
      if (items) items.push(...chunk);
      else postHistoryData(chunk);
    }
    if (items) postHistoryData(items);
  } catch (error) {
    logger.warn(`History ${snapshot ? 'snapshot' : 'stream'} for "${scope}" failed; the list may be incomplete.`, error);
  }
}

function buildWorkspaceData(): Extract<ExtensionToWebviewMessage, { type: 'workspace_data' }>['payload'] {
  const folders = (workspace.workspaceFolders ?? []).map((folder) => ({ name: folder.name, path: folder.uri.fsPath }));
  return { folders, active: getWorkspaceCwd() };
}

// Refreshes the shared model runtime's catalog and pushes the merged list to
// the webview. `force` hits the network instead of trusting the cached catalog.
function pushModelCatalog(ctx: MessageHandlerContext, modelRuntime: ModelRuntime, force = false, onUpdated?: () => void): void {
  void refreshModelCatalog(modelRuntime, force)
    .then((models) => {
      if (!models) return;
      ctx.runtime.postMessage({ type: 'models_data', payload: { models } });
      onUpdated?.();
    })
    .catch((err) => logger.error('Failed to refresh model catalog:', err));
}

// `compact` and `fork` differ only in the runtime call and their notice, so they
// share one body: resolve the target session, run it, and republish the result.
type SessionCommand = 'compact' | 'fork';
type SessionCommandMessage = Extract<WebviewToExtensionMessage, { type: 'builtin_command'; command: SessionCommand }>;

async function runSessionCommand(command: SessionCommand, msg: SessionCommandMessage, ctx: MessageHandlerContext): Promise<void> {
  const path = msg.path || ctx.runtime.getSessionFile();
  if (!path) {
    window.showInformationMessage(`Open or start a task before using /${command}.`);
    return;
  }

  const details = command === 'compact' ? await ctx.runtime.compact(path) : await ctx.runtime.fork(path);
  if (!details) return;

  // Refresh the webview from the in-memory session instead of re-opening and
  // re-parsing the same session file a second time. Both commands rewrite the
  // session file, so the current list needs refreshing too. A fork adopts the
  // branched file as the live session, so the task has to point at it.
  const targetPath = command === 'fork' ? (ctx.runtime.getSessionFile() ?? path) : path;
  postSession(ctx, msg.id || ACTIVE_TASK_ID, msg.title || '', targetPath, details);
  await postHistory(ctx, 'current');

  if (command === 'fork') {
    window.showInformationMessage('Forked session created.');
  }
}

const HANDLER_MAP: HandlerMap = {
  init: async (_, ctx) => {
    const cwd = getWorkspaceCwd();
    const services = await createAgentResources(cwd);
    const data = await getInitData(cwd, services);
    ctx.runtime.postMessage({ type: 'init_data', payload: data });
    ctx.runtime.postMessage({ type: 'workspace_data', payload: buildWorkspaceData() });
    // The webview starts with no sub-agent sessions, so it needs the current
    // list to tell a live sub-agent from one read back from disk.
    ctx.runtime.publishSubagentSessions();
    void postHistory(ctx, 'current');
    // The local catalog is enough to render the chat view, so refresh the
    // remote catalog in the background and push the merged models once it lands.
    // Reuse the runtime we just built instead of re-resolving resources.
    pushModelCatalog(ctx, services.modelRuntime);
  },
  send_message: async (msg, ctx) => {
    await ctx.runtime.startTask(msg.text, msg.attachments, msg.path);
  },
  search_files: async (msg, ctx) => {
    const paths = await searchWorkspaceFiles(msg.query, getWorkspaceCwd());
    ctx.runtime.postMessage({ type: 'search_results', payload: { query: msg.query, paths } });
  },
  search_commits: async (msg, ctx) => {
    const commits = await searchCommits(msg.query, getWorkspaceCwd());
    ctx.runtime.postMessage({ type: 'commit_results', payload: { query: msg.query, commits } });
  },
  add_to_reply_queue: (msg, ctx) => {
    ctx.runtime.replyQueue.add(msg.text, msg.attachments);
  },
  edit_reply_queue: (msg, ctx) => {
    ctx.runtime.replyQueue.edit(msg.id, msg.text);
  },
  remove_from_reply_queue: (msg, ctx) => {
    ctx.runtime.replyQueue.remove(msg.id);
  },
  open_subagent_session: async (msg, ctx) => {
    await ctx.runtime.openSubagentSession(msg.tool_call_id);
  },
  close_subagent_session: (_, ctx) => {
    ctx.runtime.closeSubagentSession();
  },
  send_subagent_message: async (msg, ctx) => {
    await ctx.runtime.sendSubagentMessage(msg.tool_call_id, msg.text, msg.attachments);
  },
  continue_task: async (msg, ctx) => {
    await ctx.runtime.continueTask(msg.path || '');
  },
  tool_response: (msg) => {
    if (msg.approved) approveApproval(msg.approval_id);
    else denyApproval(msg.approval_id);
  },
  question_response: (msg) => answerQuestion(msg.question_id, msg.text, msg.attachments),
  cancel_task: async (_, ctx) => {
    await ctx.runtime.cancelTask();
    await postHistory(ctx, 'current');
  },
  cancel_tool_call: (msg) => {
    abortToolCall(msg.tool_call_id);
  },
  builtin_command: async (msg, ctx) => {
    switch (msg.command) {
      case 'reload': {
        const outcome = await ctx.runtime.reload();
        window.showInformationMessage(
          outcome === 'busy' ? 'Wait for the current task to finish before reloading.' : 'Reloaded skills, context files, and configuration.',
        );
        return;
      }
      case 'update': {
        // Force a network refresh of the shared model runtime so both the webview
        // (via the pushed models_data) and the agent runtime read the newest catalog.
        window.showInformationMessage('Updating model catalog...');
        const services = await createAgentResources(getWorkspaceCwd());
        pushModelCatalog(ctx, services.modelRuntime, true, () => window.showInformationMessage('Model catalog updated.'));
        return;
      }
      case 'compact':
      case 'fork':
        await runSessionCommand(msg.command, msg, ctx);
        return;
      default:
        logger.warn('Unknown builtin command received:', msg);
        return;
    }
  },
  load_session: async (msg, ctx) => {
    const details = await loadSessionDetails(msg.path ?? '', getWorkspaceCwd());
    await postSession(ctx, msg.id, msg.title, msg.path, details);
  },
  view_raw_task: async (msg, ctx) => {
    const path = msg.path || ctx.runtime.getSessionFile();
    await ctx.workspace.openRawTask(path);
  },
  export_session: async (msg) => {
    const exported = await exportSession(msg.path, msg.id);
    if (exported) window.showInformationMessage('Task exported successfully!');
  },
  archive_session: async (msg, ctx) => {
    const { path, archived } = await archiveSession(msg.path);
    ctx.runtime.postMessage({ type: 'archive_result', payload: { path, archived, id: msg.id, title: msg.title } });
  },
  open_file: async (msg, ctx) => {
    const cwd = getWorkspaceCwd();
    if (msg.values?.diff) {
      await ctx.workspace.openFileInChanges(cwd, msg.text, msg.values?.line);
    } else {
      await ctx.workspace.openFile(cwd, msg.text, msg.values?.line);
    }
  },
  open_attachment: async (msg, ctx) => {
    await ctx.workspace.openAttachment(msg.attachment);
  },
  save_image: async (msg, ctx) => {
    await ctx.workspace.saveImage(msg.dataUrl, msg.filename);
  },
  get_history: async (msg, ctx) => {
    await postHistory(ctx, msg.scope);
  },
  delete_sessions: async (msg, ctx) => {
    // Stop the running agent only when we are deleting the task it is on, so a
    // list deletion never cancels an unrelated active session.
    const activePath = ctx.runtime.getSessionFile();
    if (activePath && msg.paths.includes(activePath)) {
      await ctx.runtime.cancelTask();
    }
    await deleteSessions(msg.paths);
    // Re-stream every scope after the files are gone so the webview receives an
    // authoritative, post-delete snapshot. Each scope is sent whole (not in
    // chunks) so the webview's list never transiently shrinks, which would drag
    // its pagination back a page.
    for (const target of HISTORY_SCOPES) {
      await postHistory(ctx, target, true);
    }
  },
  update_settings: async (msg) => {
    // The write triggers `onDidChangeConfiguration`, which pushes the fresh
    // settings back to the webview; no need to read them back here.
    await writeAppSettings(msg.settings);
  },
  set_model: (msg) => {
    const manager = getSettingsManager(getWorkspaceCwd());
    if (msg.model.id && msg.model.provider) {
      manager.setDefaultModelAndProvider(msg.model.provider, msg.model.id);
    }
    if (msg.thinkingLevel) {
      manager.setDefaultThinkingLevel(msg.thinkingLevel);
    }
  },
  // Deliberately synchronous: the webview sends select_workspace immediately
  // followed by init, and init must observe the rewritten cwd.
  select_workspace: (msg, ctx) => {
    setSelectedWorkspace(Uri.file(msg.path));
    ctx.runtime.postMessage({ type: 'workspace_data', payload: buildWorkspaceData() });
  },
};

export async function dispatch(message: WebviewToExtensionMessage, context: MessageHandlerContext): Promise<void> {
  logger.trace('Handling webview message:', message.type);
  try {
    const handler = HANDLER_MAP[message.type] as CommandHandler<typeof message.type>;
    await handler(message, context);
  } catch (err) {
    const errorMessage = formatThrownValue(err);
    logger.error(`Error handling message "${message.type}":`, err);
    window.showErrorMessage(`Action failed (${message.type}): ${errorMessage}`);
  }
}
