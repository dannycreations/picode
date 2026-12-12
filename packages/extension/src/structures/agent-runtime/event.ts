import { uuidv7 } from '@earendil-works/pi-ai';

import { liveSubagentForSession, SPAWN_SUBAGENT_TOOL_NAME, takeSubagentUsage } from '@pi-code/extension/structures/agent-runtime/brokers/subagent';
import { logger } from '@pi-code/shared/core/logger';
import { isSubagentEvent } from '@pi-code/shared/core/protocol';
import { resolveContextLimit } from '@pi-code/shared/utilities/common';

import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { ExtensionToWebviewMessage, SubagentEvent } from '@pi-code/shared/core/protocol';
import type { StatsData, ToolName, ToolResultDetails } from '@pi-code/shared/core/types';

interface ToolResultPart {
  readonly type: string;
  readonly text?: string;
}

export function toolResultText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (result === undefined) return '';

  const content = (result as { content?: readonly ToolResultPart[] } | undefined)?.content;
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const part of content) {
      if (part.type !== 'text' || typeof part.text !== 'string') continue;
      texts.push(part.text);
    }
    if (texts.length > 0) return texts.join('\n');
  }

  try {
    return JSON.stringify(result) ?? '';
  } catch {
    return String(result);
  }
}

function subagentMarker(session: AgentSession): true | undefined {
  return liveSubagentForSession(session.sessionId) !== undefined ? true : undefined;
}

interface MappedEvent {
  readonly message: ExtensionToWebviewMessage | null;
  readonly apiRequestId: string | null;
}

export function mapEvent(event: AgentSessionEvent, session: AgentSession, apiRequestId: string | null): MappedEvent {
  const done = (message: ExtensionToWebviewMessage | null, nextId: string | null = apiRequestId): MappedEvent => ({ message, apiRequestId: nextId });

  switch (event.type) {
    case 'agent_start':
      return done({ type: 'agent_start', payload: { path: session.sessionFile, stats: createStats(session) } });

    case 'turn_start': {
      const nextId = `api-req-${uuidv7()}`;
      return done(
        {
          type: 'api_request_start',
          payload: { id: nextId, timestamp: Date.now() },
        },
        nextId,
      );
    }

    case 'turn_end': {
      const id = apiRequestId || `api-req-${uuidv7()}`;
      const msg = event.message?.role === 'assistant' ? event.message : undefined;
      const isError = msg?.stopReason === 'error';
      return done(
        {
          type: 'api_request_end',
          payload: {
            id,
            cost: msg?.usage?.cost?.total,
            error: isError ? msg.errorMessage || 'The API request failed.' : undefined,
            stats: createStats(session),
          },
        },
        null,
      );
    }

    case 'auto_retry_start':
      return done({ type: 'api_retry_start', payload: { delayMs: event.delayMs } });

    case 'auto_retry_end':
      return done({ type: 'api_retry_end' });

    case 'message_start':
      if (event.message.role !== 'assistant') {
        return done(null);
      }
      return done({
        type: 'message_start',
        payload: { timestamp: event.message.timestamp },
      });

    case 'message_update': {
      const delta = event.assistantMessageEvent;
      if (delta.type === 'text_delta') {
        return done({ type: 'stream_delta', payload: { text: delta.delta } });
      }
      if (delta.type === 'thinking_delta') {
        return done({ type: 'stream_delta', payload: { thinking: delta.delta } });
      }
      return done(null);
    }

    case 'message_end':
      if (event.message.role !== 'assistant') {
        return done(null);
      }
      // No stats here: `turn_end` follows with the same snapshot, and
      // `createStats` rescans the whole session on every call.
      return done({
        type: 'message_end',
        payload: {
          cost: event.message.usage?.cost?.total,
        },
      });

    // Only the tool cases need the owning sub-agent, and a session can emit
    // thousands of streaming deltas per turn, so the lookup stays inside them.
    case 'tool_execution_start': {
      const subagent = subagentMarker(session);
      return done({
        type: 'tool_execution_start',
        payload: {
          id: event.toolCallId,
          tool_name: event.toolName as ToolName,
          arguments: event.args,
          subagent,
        },
      });
    }

    case 'tool_execution_update': {
      const subagent = subagentMarker(session);
      const result = toolResultText(event.partialResult);
      const steps = (event.partialResult as { details?: { steps?: string } } | undefined)?.details?.steps;
      const subtitle =
        event.toolName === SPAWN_SUBAGENT_TOOL_NAME
          ? steps
              ?.split('\n')
              .map((line) => line.trim())
              .filter(Boolean)
              .pop()
          : undefined;
      return done({
        type: 'tool_execution_update',
        payload: { id: event.toolCallId, result, subagent, subtitle },
      });
    }

    case 'tool_execution_end': {
      const subagent = subagentMarker(session);
      const toolResult = event.result as { details?: ToolResultDetails } | undefined;
      const details = toolResult?.details;
      return done({
        type: 'tool_execution_end',
        payload: {
          id: event.toolCallId,
          result: toolResultText(event.result),
          diff: details?.diff,
          duration: details?.duration,
          todos: details?.todos,
          files: details?.files,
          subtitle: details?.subtitle,
          exit_code: details?.exitCode,
          cancelled: details?.cancelled,
          is_error: event.isError,
          subagent,
        },
      });
    }

    case 'agent_settled': {
      // Sub-agent spend is recorded in memory only, so it never lands in the
      // session file. Take it before the stats check so a stats failure on
      // this settle cannot strand it for the next turn.
      const child = takeSubagentUsage(session.sessionId);
      const stats = createStats(session);
      if (!stats) return done({ type: 'agent_settled' });

      return done({
        type: 'agent_settled',
        payload: {
          ...stats,
          tokensIn: stats.tokensIn + child.tokensIn,
          tokensOut: stats.tokensOut + child.tokensOut,
          totalCost: stats.totalCost + child.cost,
        },
      });
    }

    case 'compaction_start':
      return done({ type: 'compaction_start' });

    case 'compaction_end': {
      const stats = createStats(session);
      return stats ? done({ type: 'compaction_end', payload: stats }) : done(null);
    }

    default:
      logger.debug(`Ignoring unmapped agent session event: ${event.type}`);
      return done(null);
  }
}

function withoutSubagent<T extends { readonly subagent?: boolean }>(payload: T): Omit<T, 'subagent'> {
  const { subagent: _subagent, ...rest } = payload;
  return rest;
}

export function toSubagentEvent(message: ExtensionToWebviewMessage): SubagentEvent | null {
  if (!isSubagentEvent(message)) return null;

  // The sub-agent pane does not render the owning sub-agent, so the field is
  // dropped from the three tool events that carry it.
  switch (message.type) {
    case 'tool_execution_start':
      return { type: message.type, payload: withoutSubagent(message.payload) };
    case 'tool_execution_update':
      return { type: message.type, payload: withoutSubagent(message.payload) };
    case 'tool_execution_end':
      return { type: message.type, payload: withoutSubagent(message.payload) };
    default:
      return message;
  }
}

export function createStats(session: AgentSession): StatsData | undefined {
  try {
    const stats = session.getSessionStats();
    return {
      tokensIn: stats.tokens.input,
      tokensOut: stats.tokens.output,
      cacheReads: stats.tokens.cacheRead,
      cacheWrites: stats.tokens.cacheWrite,
      totalCost: stats.cost,
      contextTokens: stats.contextUsage?.tokens ?? null,
      contextLimit: resolveContextLimit(stats.contextUsage?.contextWindow ?? session.model?.contextWindow),
    };
  } catch (err) {
    logger.error('Failed to create session stats message:', err);
    return undefined;
  }
}
