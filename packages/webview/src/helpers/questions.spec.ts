import { describe, expect, it } from 'vitest';

import { parseQuestionData } from '@pi-code/webview/helpers/questions';

import type { ToolArguments } from '@pi-code/shared/core/types';

describe('parseQuestionData', () => {
  it('should extract the question and suggestion texts', () => {
    const args: ToolArguments = {
      question: 'Which package manager should I use?',
      follow_up: [{ text: 'Use pnpm' }, { text: 'Use npm' }],
    };

    expect(parseQuestionData(args)).toEqual({
      question: 'Which package manager should I use?',
      suggestions: ['Use pnpm', 'Use npm'],
    });
  });

  it('should drop blank and empty suggestions', () => {
    const args: ToolArguments = { question: 'Continue?', follow_up: [{ text: 'Yes' }, { text: '  ' }, { text: '' }] };

    expect(parseQuestionData(args)).toEqual({ question: 'Continue?', suggestions: ['Yes'] });
  });

  it('should return undefined for missing or unrelated arguments', () => {
    expect(parseQuestionData(undefined)).toBeUndefined();
    expect(parseQuestionData({ path: 'unrelated.ts' })).toBeUndefined();
  });
});
