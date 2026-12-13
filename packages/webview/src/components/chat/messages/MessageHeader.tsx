import { cn } from 'cn';
import { ChevronUp } from 'lucide-react';

import { Accordion } from '@pi-code/webview/components/shared/Accordion';

import type { FC, ReactNode } from 'react';

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

interface MessageHeaderProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly timestamp: number;
  readonly onClick?: () => void;
  readonly children?: ReactNode;
}

export const MessageHeader: FC<MessageHeaderProps> = ({ icon, title, timestamp, onClick, children }) => (
  <div
    className={cn(
      'flex items-center gap-2 mb-1.5 break-words font-semibold text-vscode-foreground opacity-85 select-none',
      onClick ? 'cursor-pointer' : '',
    )}
    onClick={onClick}
  >
    {icon}
    <span className="font-bold">{title}</span>
    {children}
    <span className="text-muted font-normal ml-auto">{formatTime(timestamp)}</span>
  </div>
);

interface CollapsibleTextBlockProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly timestamp: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly className?: string;
  readonly body: ReactNode;
}

export const CollapsibleTextBlock: FC<CollapsibleTextBlockProps> = ({ icon, title, timestamp, open, onToggle, className, body }) => (
  <div className={className}>
    <MessageHeader icon={icon} title={title} timestamp={timestamp} onClick={onToggle}>
      <ChevronUp size={14} className={cn('transition-transform duration-200', !open && 'rotate-180')} />
    </MessageHeader>
    <Accordion open={open}>
      <div className="ml-6 border-l border-vscode-descriptionForeground/20 pl-4 pb-1 text-muted whitespace-pre-wrap break-words leading-relaxed select-text max-h-60 overflow-y-auto">
        {body}
      </div>
    </Accordion>
  </div>
);
