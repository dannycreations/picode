import { describe, expect, it } from 'vitest';

import { getMessageSearchText, resolveActiveMatch } from '@pi-code/webview/components/chat/hooks/useChatSearch';

import type { ChatMessage } from '@pi-code/shared/core/types';

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return { id: 'm1', sender: 'assistant', text: '', timestamp: 0, ...overrides } as ChatMessage;
}

describe('getMessageSearchText', () => {
  it('concatenates reasoning then text for assistant messages', () => {
    const text = getMessageSearchText(makeMessage({ sender: 'assistant', reasoning: 'think', text: 'say' }));
    expect(text).toBe('think\nsay');
  });

  it('includes the question and answer for ask_question tools', () => {
    const text = getMessageSearchText(
      makeMessage({
        sender: 'tool',
        toolName: 'ask_question',
        toolArgs: { question: 'Pick one', follow_up: [] },
        diff: JSON.stringify({ details: { response: 'answer' } }),
      }),
    );
    expect(text).toContain('Pick one');
    expect(text).toContain('answer');
  });
});

describe('resolveActiveMatch', () => {
  it('keeps a stored selection made for the current query', () => {
    expect(resolveActiveMatch({ query: 'leak', index: 2 }, 'leak', 5)).toBe(2);
  });

  it('restarts at the first match for a new query', () => {
    expect(resolveActiveMatch({ query: 'leak', index: 2 }, 'other', 5)).toBe(0);
  });

  it('restarts when the transcript shrank past the stored index', () => {
    expect(resolveActiveMatch({ query: 'leak', index: 4 }, 'leak', 2)).toBe(0);
  });

  it('reports no active match when nothing matches', () => {
    expect(resolveActiveMatch({ query: 'leak', index: 0 }, 'leak', 0)).toBe(-1);
  });
});
