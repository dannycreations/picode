import { useCallback } from 'react';

import { ACTIVE_TASK_ID } from '@pi-code/shared/core/constants';
import { parseBuiltinCommand } from '@pi-code/shared/utilities/commands';
import { DEFAULT_CONTEXT_LIMIT } from '@pi-code/shared/utilities/common';
import { patchMessage } from '@pi-code/webview/helpers/messages';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { ActiveTaskState, Attachment, ChatMessage, StatsData } from '@pi-code/shared/core/types';

interface UseChatActionsReturn {
  readonly handleSendPrompt: (text: string, attachments: Attachment[]) => void;
  readonly handleSendSubagentPrompt: (text: string, attachments: Attachment[]) => void;
  readonly handleToolResponse: (msgId: string, approved: boolean) => void;
  readonly handleAnswerQuestion: (questionId: string, text: string, attachments?: Attachment[]) => void;
  readonly handleCloseTask: () => void;
  readonly handleCancelTask: () => void;
  readonly handleDeleteActiveTask: () => void;
}

function sendablePrompt(text: string, attachments: readonly Attachment[]): string | null {
  const trimmed = text.trim();
  if (trimmed) return trimmed;
  if (attachments.some((attachment) => attachment.kind === 'text')) return '(see attached text)';
  if (attachments.some((attachment) => attachment.kind === 'image')) return '(see attached image)';
  return null;
}

// The host reads a missing list as none, so it is only sent when there is one.
function outgoingAttachments(attachments: Attachment[]): Attachment[] | undefined {
  return attachments.length > 0 ? attachments : undefined;
}

function buildUserMessage(text: string, attachments: Attachment[]): ChatMessage {
  return { id: crypto.randomUUID(), sender: 'user', text, attachments, timestamp: Date.now() };
}

const EMPTY_STATS: StatsData = {
  tokensIn: 0,
  tokensOut: 0,
  cacheWrites: 0,
  cacheReads: 0,
  totalCost: 0,
  contextTokens: 0,
  contextLimit: DEFAULT_CONTEXT_LIMIT,
};

function createActiveTask(id: string, title: string, messages: ChatMessage[]): ActiveTaskState {
  return { id, title, messages, ...EMPTY_STATS };
}

export const useChatActions = (pendingQuestionId: string | undefined, scrollToBottom: () => void): UseChatActionsReturn => {
  // Acting on a row means the user is engaged with the newest output, so
  // re-engage bottom-follow before the response to that action arrives.
  const handleAnswerQuestion = useCallback(
    (questionId: string, text: string, attachments: Attachment[] = []): void => {
      const answer = sendablePrompt(text, attachments);
      if (answer === null) return;
      scrollToBottom();

      const outgoing = outgoingAttachments(attachments);

      useChatStore.setState((state) => ({
        isRunning: true,
        activeTask: state.activeTask
          ? {
              ...state.activeTask,
              messages: patchMessage(state.activeTask.messages, questionId, {
                toolStatus: 'completed',
                diff: answer,
                ...(outgoing && { attachments: outgoing }),
              }),
            }
          : null,
      }));
      useChatStore.getState().send({ type: 'question_response', question_id: questionId, text: answer, attachments: outgoing });
    },
    [scrollToBottom],
  );

  const handleSendPrompt = useCallback(
    (text: string, attachments: Attachment[]): void => {
      const promptText = sendablePrompt(text, attachments);
      if (promptText === null) return;

      const outgoing = outgoingAttachments(attachments);
      const store = useChatStore.getState();
      const { activeTask, isRunning } = store;

      // A pending question owns the input box: the reply answers the tool call
      // instead of starting a new turn. ChatView derives the id from the task
      // on screen, so both agree on which question the composer answers.
      if (pendingQuestionId) {
        handleAnswerQuestion(pendingQuestionId, promptText, attachments);
        return;
      }

      // Builtin commands are executed by the extension and must not create a
      // chat bubble or start an agent run. This is parsed from the prompt text
      // itself rather than the fetched command list, so it stays correct before
      // the `init_data` response arrives.
      const builtin = parseBuiltinCommand(promptText);
      switch (builtin) {
        case 'reload':
        case 'update':
          store.send({ type: 'builtin_command', command: builtin });
          return;
        case 'compact':
          store.compact();
          return;
        case 'fork':
          store.send({ type: 'builtin_command', command: 'fork', id: '', path: activeTask?.path, title: activeTask?.title ?? '' });
          return;
      }

      // A running agent cannot take a new turn, so the reply is queued and
      // steered into the current one instead.
      if (activeTask && isRunning) {
        store.send({ type: 'add_to_reply_queue', text: promptText, attachments: outgoing });
        return;
      }

      const userMsg = buildUserMessage(promptText, attachments);

      useChatStore.setState((state) => ({
        isRunning: true,
        activeTask: state.activeTask
          ? { ...state.activeTask, messages: [...state.activeTask.messages, userMsg] }
          : createActiveTask(ACTIVE_TASK_ID, promptText, [userMsg]),
      }));
      store.send({
        type: 'send_message',
        text: promptText,
        path: activeTask?.path,
        attachments: outgoing,
      });
    },
    [handleAnswerQuestion, pendingQuestionId],
  );

  // A reply to an open sub-agent steers its running turn instead of starting
  // a new one, and a settled sub-agent accepts no further messages.
  const handleSendSubagentPrompt = useCallback((text: string, attachments: Attachment[]): void => {
    const promptText = sendablePrompt(text, attachments);
    if (promptText === null) return;

    const store = useChatStore.getState();
    const subagent = store.subagent;
    if (!subagent?.isRunning) return;

    const userMsg = buildUserMessage(promptText, attachments);
    useChatStore.setState({ subagent: { ...subagent, task: { ...subagent.task, messages: [...subagent.task.messages, userMsg] } } });
    store.send({
      type: 'send_subagent_message',
      tool_call_id: subagent.toolCallId,
      text: promptText,
      attachments: outgoingAttachments(attachments),
    });
  }, []);

  const handleToolResponse = useCallback(
    (msgId: string, approved: boolean): void => {
      scrollToBottom();
      const store = useChatStore.getState();
      // The approval can sit in the task and in the sub-agent session at once,
      // so both copies are settled here; answering also marks the task running.
      store.respondToApproval(msgId, approved);
      store.send({ type: 'tool_response', approval_id: msgId, approved });
    },
    [scrollToBottom],
  );

  const handleCancelTask = useCallback((): void => {
    useChatStore.getState().send({ type: 'cancel_task' });
  }, []);

  const handleCloseTask = useCallback((): void => {
    const store = useChatStore.getState();
    store.send({ type: 'cancel_task' });
    useChatStore.setState({ activeTask: null, subagent: null, isRunning: false, view: 'chat' });
  }, []);

  const handleDeleteActiveTask = useCallback((): void => {
    const store = useChatStore.getState();
    if (store.activeTask?.path) store.deleteSessions([store.activeTask.path]);
    // The host's delete_sessions handler cancels the running agent and
    // re-streams the scopes, so we only clear the local view here.
    useChatStore.setState({ activeTask: null, isRunning: false });
  }, []);

  return {
    handleSendPrompt,
    handleSendSubagentPrompt,
    handleToolResponse,
    handleAnswerQuestion,
    handleCloseTask,
    handleCancelTask,
    handleDeleteActiveTask,
  };
};
