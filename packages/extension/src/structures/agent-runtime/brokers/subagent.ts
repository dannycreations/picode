import { logger } from '@pi-code/shared/core/logger';

import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { ToolName } from '@pi-code/shared/core/types';

export const SPAWN_SUBAGENT_TOOL_NAME = 'spawn_subagent' as ToolName;

export interface SubagentUsage {
  readonly turns: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly cost: number;
}

export const ZERO_SUBAGENT_USAGE: SubagentUsage = Object.freeze({ turns: 0, tokensIn: 0, tokensOut: 0, cost: 0 });

export interface LiveSubagent {
  readonly toolCallId: string;
  readonly description: string;
  readonly task: string;
  readonly ready: Promise<AgentSession | null>;
  session: AgentSession | null;
}

interface LiveSubagentEntry extends LiveSubagent {
  readonly attach: (session: AgentSession | null) => void;
}

const liveSubagents = new Map<string, LiveSubagentEntry>();

// The live registry is the only record of which sessions belong to sub-agents;
// concurrency is capped at three, so a scan beats keeping a second map in sync.
function liveEntryForSession(sessionId: string): LiveSubagentEntry | undefined {
  for (const entry of liveSubagents.values()) {
    if (entry.session?.sessionId === sessionId) return entry;
  }
  return undefined;
}

export function isSubagentSession(sessionId: string): boolean {
  return liveEntryForSession(sessionId) !== undefined;
}

export function getSubagentSession(sessionId: string): string | undefined {
  return liveEntryForSession(sessionId)?.toolCallId;
}

type SessionsListener = (toolCallIds: readonly string[]) => void;

let sessionsListener: SessionsListener | null = null;

export function liveSubagentToolCallIds(): readonly string[] {
  return [...liveSubagents.values()].filter((entry) => entry.session !== null).map((entry) => entry.toolCallId);
}

export function onSubagentSessionsChanged(listener: SessionsListener): () => void {
  sessionsListener = listener;
  return () => {
    if (sessionsListener === listener) sessionsListener = null;
  };
}

function notifySessionsChanged(): void {
  sessionsListener?.(liveSubagentToolCallIds());
}

export function registerLiveSubagent(toolCallId: string, description: string, task: string): void {
  let attach!: (session: AgentSession | null) => void;
  const ready = new Promise<AgentSession | null>((resolve) => {
    attach = resolve;
  });
  liveSubagents.set(toolCallId, { toolCallId, description, task, session: null, ready, attach });
}

export function attachLiveSubagentSession(toolCallId: string, session: AgentSession): void {
  const entry = liveSubagents.get(toolCallId);
  if (!entry) return;
  entry.session = session;
  entry.attach(session);
  notifySessionsChanged();
}

export function getLiveSubagent(toolCallId: string): LiveSubagent | undefined {
  return liveSubagents.get(toolCallId);
}

function disposeEntry(entry: LiveSubagentEntry): void {
  // Settle a still-pending `ready` so anyone waiting on a sub-agent that was
  // torn down mid-start does not hang.
  entry.attach(null);
  try {
    entry.session?.dispose();
  } catch (err) {
    logger.error('Failed to dispose sub-agent session:', err);
  }
}

export function unregisterLiveSubagent(toolCallId: string): void {
  const entry = liveSubagents.get(toolCallId);
  if (!entry) return;
  liveSubagents.delete(toolCallId);
  disposeEntry(entry);
  notifySessionsChanged();
}

// Sub-agents are in-memory, so their spend never reaches the persisted
// session file. The parent's live header stats are the only place it can show
// up, so each records here keyed by parent session and is folded into the
// next `agent_settled` payload, then cleared.
const childUsageBySession = new Map<string, SubagentUsage>();

export function recordSubagentUsage(sessionId: string, usage: SubagentUsage): void {
  const previous = childUsageBySession.get(sessionId) ?? ZERO_SUBAGENT_USAGE;
  childUsageBySession.set(sessionId, {
    turns: previous.turns + usage.turns,
    tokensIn: previous.tokensIn + usage.tokensIn,
    tokensOut: previous.tokensOut + usage.tokensOut,
    cost: previous.cost + usage.cost,
  });
}

export function takeSubagentUsage(sessionId: string): SubagentUsage {
  const usage = childUsageBySession.get(sessionId) ?? ZERO_SUBAGENT_USAGE;
  childUsageBySession.delete(sessionId);
  return usage;
}

export function releaseLiveSubagents(): void {
  // Unfolded usage belongs to the session being torn down; keeping it would
  // leak it into the next Runtime's header stats.
  childUsageBySession.clear();
  if (liveSubagents.size === 0) return;
  for (const entry of liveSubagents.values()) {
    disposeEntry(entry);
  }
  liveSubagents.clear();
  notifySessionsChanged();
}
