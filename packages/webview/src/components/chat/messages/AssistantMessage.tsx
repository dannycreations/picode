import { cn } from 'cn';
import { Lightbulb, MessageCircle } from 'lucide-react';
import { useMemo, useState } from 'react';

import { hasVisibleText } from '@pi-code/shared/utilities/common';
import { Markdown } from '@pi-code/webview/components/chat/markdown/Markdown';
import { CollapsibleTextBlock, MessageHeader } from '@pi-code/webview/components/chat/messages/MessageHeader';
import { locateOccurrences, SearchableText } from '@pi-code/webview/components/shared/Highlight';
import { Spinner } from '@pi-code/webview/components/shared/Spinner';

import type { FC } from 'react';
import type { AssistantChatMessage } from '@pi-code/shared/core/types';
import type { SearchContext } from '@pi-code/webview/components/shared/Highlight';

interface AssistantMessageProps {
  readonly message: AssistantChatMessage;
  readonly search?: SearchContext;
}

export const AssistantMessage: FC<AssistantMessageProps> = ({ message, search }) => {
  const [isReasoningExpanded, setIsReasoningExpanded] = useState(false);

  // What the answer shows is settled when the fragment arrives, so the answer
  // that is still streaming in is never read from end to end.
  const hasText = hasVisibleText(message.text);
  const hasReasoning = hasVisibleText(message.reasoning);
  const reasoning = hasReasoning ? (message.reasoning ?? '').trim() : '';
  // The scan is over the whole reasoning text; memoize it so unrelated
  // re-renders (hover, sibling rows) do not rescan unchanged text.
  const { count: reasoningCount, active: reasoningActive } = useMemo(() => locateOccurrences(reasoning, search), [reasoning, search]);
  // Reveal the reasoning block when the active match lives inside it, so the
  // highlight is visible; collapse it again once the match moves elsewhere
  // (unless the user opened it manually).
  const showReasoning = isReasoningExpanded || reasoningActive !== -1;

  // Markdown is memo'd and reparses on a new `search` identity, so the object
  // is built only when a value it holds actually changes.
  const answerSearch = useMemo(
    () => (search ? { ...search, globalOffset: search.globalOffset + (hasReasoning ? reasoningCount : 0) } : undefined),
    [search, hasReasoning, reasoningCount],
  );

  return (
    <div className="group flex flex-col gap-1.5">
      {hasReasoning && (
        <CollapsibleTextBlock
          className={cn('flex flex-col', hasText && 'mb-2')}
          icon={message.toolStatus === 'running' && !hasText ? <Spinner /> : <Lightbulb size={14} className="text-vscode-focusBorder shrink-0" />}
          title="Thinking"
          timestamp={message.timestamp}
          open={showReasoning}
          onToggle={() => setIsReasoningExpanded(!isReasoningExpanded)}
          body={<SearchableText text={reasoning} search={search} />}
        />
      )}

      {hasText && (
        <div className="flex flex-col gap-1.5">
          <MessageHeader
            icon={message.toolStatus === 'running' ? <Spinner /> : <MessageCircle size={14} className="text-vscode-focusBorder shrink-0" />}
            title="Answer"
            timestamp={message.timestamp}
          />
          <div className="ml-6 text-sm leading-normal text-vscode-foreground select-text">
            <Markdown markdown={message.text} search={answerSearch} />
          </div>
        </div>
      )}
    </div>
  );
};
