import type { ToolChatMessage } from '@pi-code/shared/core/types';

interface RawQuestionArgs {
  readonly question?: unknown;
  readonly follow_up?: unknown;
}

interface QuestionView {
  readonly question: string;
  readonly suggestions: string[];
  readonly answer: string;
}

export function getQuestionView(message: ToolChatMessage): QuestionView {
  const parsed = message.toolArgs as RawQuestionArgs | undefined;
  const question = typeof parsed?.question === 'string' ? parsed.question : undefined;
  const suggestions =
    question === undefined
      ? []
      : (Array.isArray(parsed?.follow_up) ? parsed.follow_up : [])
          .map((item) => (typeof item === 'string' ? item : ((item as { text?: unknown })?.text ?? '')))
          .filter((text): text is string => typeof text === 'string' && text.trim() !== '');

  return {
    question: question ?? message.text,
    suggestions,
    answer: message.toolStatus === 'denied' ? '' : (message.diff ?? ''),
  };
}
