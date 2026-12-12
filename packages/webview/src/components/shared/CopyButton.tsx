import { cn } from 'cn';
import { Check, Copy } from 'lucide-react';

import { useCopyToClipboard } from '@pi-code/webview/hooks/useCopyToClipboard';

interface CopyButtonProps {
  readonly text: string;
  readonly size?: number;
  readonly className?: string;
}

export function CopyButton({ text, className, size = 14 }: CopyButtonProps) {
  const { showCopy, copy } = useCopyToClipboard();
  return (
    <button type="button" className={cn('icon-button', className)} onClick={(e) => void copy(text, e)}>
      {showCopy ? <Check size={size} /> : <Copy size={size} />}
    </button>
  );
}
