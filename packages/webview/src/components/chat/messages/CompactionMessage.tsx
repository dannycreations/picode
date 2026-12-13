import { Lightbulb } from 'lucide-react';
import { useState } from 'react';

import { CollapsibleTextBlock } from '@pi-code/webview/components/chat/messages/MessageHeader';
import { SearchableText } from '@pi-code/webview/components/shared/Highlight';

import type { FC } from 'react';
import type { CompactionChatMessage } from '@pi-code/shared/core/types';
import type { SearchContext } from '@pi-code/webview/components/shared/Highlight';

interface CompactionMessageProps {
  readonly message: CompactionChatMessage;
  readonly search?: SearchContext;
}

export const CompactionMessage: FC<CompactionMessageProps> = ({ message, search }) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const summary = message.text?.trim() ?? '';
  if (summary === '') return null;

  return (
    <div className="group flex flex-col gap-1.5">
      <CollapsibleTextBlock
        icon={<Lightbulb size={14} className="text-vscode-focusBorder shrink-0" />}
        title="Compaction"
        timestamp={message.timestamp}
        open={isExpanded}
        onToggle={() => setIsExpanded(!isExpanded)}
        body={<SearchableText text={summary} search={search} />}
      />
    </div>
  );
};
