import type { TodoItem } from '@pi-code/shared/utilities/todo';

export type ModelThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ActiveTaskState extends StatsData {
  readonly id: string;
  readonly title: string;
  readonly messages: ChatMessage[];
  readonly path?: string;
  readonly isArchived?: boolean;
}

export interface StatsData {
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly cacheWrites?: number;
  readonly cacheReads?: number;
  readonly totalCost: number;
  readonly contextTokens: number | null;
  readonly contextLimit: number;
}

export type ToolName =
  'ask_question' | 'delete_file' | 'edit_file' | 'execute_command' | 'mcp' | 'read_file' | 'spawn_subagent' | 'update_todo' | 'write_file';

export type ToolStatus = 'approval' | 'cancelled' | 'completed' | 'denied' | 'running';

export interface LineRange {
  start: number;
  end: number;
}

export type ToolArguments =
  // ask_question
  | { question: string; follow_up: Array<{ text: string }> }
  // delete_file
  | { path: string }
  // edit_file
  | { path: string; search: string; replace: string; expected?: number }
  // execute_command
  | { command: string; cwd?: string | null; timeout?: number }
  // read_file
  | { files: Array<{ path: string; ranges?: Array<LineRange> }> }
  // spawn_subagent
  | { description: string; task: string; mutate?: boolean }
  // update_todo
  | { todos: Array<TodoItem> }
  // write_file
  | { path: string; content: string }
  // mcp
  | { server?: string; tool?: string; arguments?: Record<string, unknown> };

export interface ReadFileSection {
  readonly path: string;
  readonly content: string;
}

export interface ToolResultDetails {
  readonly diff?: string;
  readonly todos?: TodoItem[];
  readonly files?: ReadonlyArray<ReadFileSection>;
  readonly duration?: number;
  readonly subtitle?: string;
  readonly exitCode?: number | null;
  readonly cancelled?: boolean;
}

interface ImageAttachment {
  readonly kind: 'image';
  readonly dataUrl: string;
}

export interface TextAttachment {
  readonly kind: 'text';
  readonly content: string;
  readonly language?: string;
}

export type Attachment = ImageAttachment | TextAttachment;

export interface ToolSection {
  readonly id?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly content?: string;
  readonly language?: string;
  readonly openPath?: string;
  readonly timestamp?: number;
  readonly duration?: number;
  readonly exitCode?: number | null;
  readonly status?: ToolStatus;
  readonly approvalMessage?: ChatMessage;
}

interface ChatMessageBase {
  readonly id: string;
  readonly text: string;
  readonly timestamp: number;
}

export interface ApiRequestChatMessage extends ChatMessageBase {
  readonly sender: 'api_request';
  readonly toolStatus?: ToolStatus;
  readonly errorMessage?: string;
  readonly cost?: number;
  readonly retryAt?: number;
  readonly requestChainId?: string;
}

export interface AssistantChatMessage extends ChatMessageBase {
  readonly sender: 'assistant';
  readonly toolStatus?: ToolStatus;
  readonly reasoning?: string;
  readonly cost?: number;
}

export interface CheckpointChatMessage extends ChatMessageBase {
  readonly sender: 'checkpoint';
}

export interface ErrorChatMessage extends ChatMessageBase {
  readonly sender: 'error';
  readonly errorMessage?: string;
}

export interface CompactionChatMessage extends ChatMessageBase {
  readonly sender: 'compaction';
  readonly cost?: number;
}

export interface QueueChatMessage extends ChatMessageBase {
  readonly sender: 'queue';
  readonly attachments?: readonly Attachment[];
}

export interface ToolChatMessage extends ChatMessageBase {
  readonly sender: 'tool';
  readonly toolName?: ToolName;
  readonly toolArgs?: ToolArguments;
  readonly toolStatus?: ToolStatus;
  readonly diff?: string;
  readonly todos?: TodoItem[];
  readonly errorMessage?: string;
  readonly subtitle?: string;
  readonly toolCallId?: string;
  readonly exitCode?: number | null;
  readonly duration?: number;
  readonly pausedAt?: number;
  readonly attachments?: readonly Attachment[];
  readonly files?: ReadonlyArray<ReadFileSection>;
  readonly toolSections?: ReadonlyArray<ToolSection>;
}

export interface UserChatMessage extends ChatMessageBase {
  readonly sender: 'user';
  readonly attachments?: readonly Attachment[];
}

export type ChatMessage =
  | ApiRequestChatMessage
  | AssistantChatMessage
  | CheckpointChatMessage
  | CompactionChatMessage
  | ErrorChatMessage
  | QueueChatMessage
  | ToolChatMessage
  | UserChatMessage;
