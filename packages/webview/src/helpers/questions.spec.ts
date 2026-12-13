import { describe, expect, it } from 'vitest';

import { getQuestionView } from '@pi-code/webview/helpers/questions';

import type { ToolArguments, ToolChatMessage } from '@pi-code/shared/core/types';

function questionMessage(toolArgs: ToolArguments | undefined, overrides: Partial<ToolChatMessage> = {}): ToolChatMessage {
  return {
    id: 'q1',
    sender: 'tool',
    text: 'ask_question',
    timestamp: 1,
    toolName: 'ask_question',
    toolArgs,
    toolStatus: 'running',
    ...overrides,
  };
}

describe('getQuestionView', () => {
  it('should extract the question and suggestion texts', () => {
    const args: ToolArguments = {
      question: 'Which package manager should I use?',
      follow_up: [{ text: 'Use pnpm' }, { text: 'Use npm' }],
    };

    expect(getQuestionView(questionMessage(args))).toEqual({
      question: 'Which package manager should I use?',
      suggestions: ['Use pnpm', 'Use npm'],
      answer: '',
    });
  });

  it('should drop blank and empty suggestions', () => {
    const args: ToolArguments = { question: 'Continue?', follow_up: [{ text: 'Yes' }, { text: '  ' }, { text: '' }] };

    expect(getQuestionView(questionMessage(args)).suggestions).toEqual(['Yes']);
  });

  it('should fall back to the row text when the arguments carry no question', () => {
    expect(getQuestionView(questionMessage(undefined, { text: 'fallback?' }))).toMatchObject({
      question: 'fallback?',
      suggestions: [],
    });
    expect(getQuestionView(questionMessage({ path: 'unrelated.ts' }, { text: 'fallback?' }))).toMatchObject({
      question: 'fallback?',
      suggestions: [],
    });
  });

  it('should hide the answer of a denied question', () => {
    const message = questionMessage(undefined, { toolStatus: 'denied', diff: 'some answer' });

    expect(getQuestionView(message).answer).toBe('');
  });
});
