import { cn } from 'cn';
import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { logger } from '@pi-code/shared/core/logger';

import type { MouseEvent } from 'react';

interface CopyButtonProps {
  readonly text: string;
  readonly size?: number;
  readonly className?: string;
}

const COPY_FEEDBACK_MS = 2000;

export function CopyButton({ text, className, size = 14 }: CopyButtonProps) {
  const [showCopy, setShowCopy] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const copy = async (e: MouseEvent): Promise<void> => {
    e.stopPropagation();

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      logger.error('Failed to copy to clipboard:', error instanceof Error ? error : new Error('Failed to copy to clipboard'));
      return;
    }

    setShowCopy(true);
    timeoutRef.current = setTimeout(() => {
      setShowCopy(false);
      timeoutRef.current = null;
    }, COPY_FEEDBACK_MS);
  };

  return (
    <button type="button" className={cn('icon-button', className)} onClick={(e) => void copy(e)}>
      {showCopy ? <Check size={size} /> : <Copy size={size} />}
    </button>
  );
}
