import { cn } from 'cn';
import { Check, CheckCheck, ChevronUp, X } from 'lucide-react';
import { useState } from 'react';

import { standardizePath } from '@pi-code/shared/utilities/common';
import { Accordion } from '@pi-code/webview/components/shared/Accordion';
import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';

import type { FC, ReactNode } from 'react';

interface ToolPatternProps {
  readonly patterns: readonly string[];
  readonly allowedPatterns: readonly string[];
  readonly deniedPatterns: readonly string[];
  readonly onToggleAllow: (pattern: string) => void;
  readonly onToggleDeny: (pattern: string) => void;
}

interface PatternToggleProps {
  readonly active: boolean;
  readonly activeClass: string;
  readonly inactiveClass: string;
  readonly label: string;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}

const PatternToggle: FC<PatternToggleProps> = ({ active, activeClass, inactiveClass, label, onToggle, children }) => (
  <Tooltip content={label}>
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      className={cn('p-1 rounded transition-all cursor-pointer', active ? activeClass : inactiveClass)}
    >
      {children}
    </button>
  </Tooltip>
);

export const ToolPattern = ({ patterns, allowedPatterns, deniedPatterns, onToggleAllow, onToggleDeny }: ToolPatternProps) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const statusOf = (pattern: string): 'allowed' | 'denied' | 'none' =>
    allowedPatterns.includes(pattern) ? 'allowed' : deniedPatterns.includes(pattern) ? 'denied' : 'none';

  return (
    <div className="border-t border-vscode-editorGroup-border/30 bg-vscode-input-background">
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        aria-label={isExpanded ? 'Collapse patterns' : 'Manage auto-approved patterns'}
        className="w-full px-3 py-2 flex items-center justify-between hover:bg-vscode-list-hoverBackground transition-colors cursor-pointer"
      >
        <span className={cn('text-sm flex-1 text-left', isExpanded ? 'text-vscode-foreground' : 'text-vscode-descriptionForeground')}>
          <CheckCheck className="size-3 inline-block mr-2" />
          Manage auto-approved patterns
        </span>
        <ChevronUp className={cn('size-4 transition-transform text-vscode-descriptionForeground', !isExpanded && '-rotate-180')} />
      </button>

      <Accordion open={isExpanded}>
        <div className="pl-2 pr-2 pt-1 pb-2 space-y-2">
          {patterns.map((pattern) => {
            const status = statusOf(pattern);

            return (
              <div key={pattern} className="flex items-center gap-2">
                <span className="flex-1 min-w-0 font-mono text-xs text-vscode-foreground px-1.5 py-1.5">
                  <Tooltip content={standardizePath(pattern)}>
                    <span className="inline-block max-w-full truncate">{standardizePath(pattern)}</span>
                  </Tooltip>
                </span>
                <div className="flex items-center gap-1">
                  <PatternToggle
                    active={status === 'allowed'}
                    activeClass="bg-vscode-charts-green/15 text-vscode-charts-green hover:bg-vscode-charts-green/25"
                    inactiveClass="text-vscode-descriptionForeground hover:text-vscode-charts-green hover:bg-vscode-list-hoverBackground"
                    label={status === 'allowed' ? 'Remove from allowed' : 'Add to allowed'}
                    onToggle={() => onToggleAllow(pattern)}
                  >
                    <Check className="size-3.5" />
                  </PatternToggle>
                  <PatternToggle
                    active={status === 'denied'}
                    activeClass="bg-vscode-charts-red/15 text-vscode-charts-red hover:bg-vscode-charts-red/25"
                    inactiveClass="text-vscode-descriptionForeground hover:text-vscode-charts-red hover:bg-vscode-list-hoverBackground"
                    label={status === 'denied' ? 'Remove from denied' : 'Add to denied'}
                    onToggle={() => onToggleDeny(pattern)}
                  >
                    <X className="size-3.5" />
                  </PatternToggle>
                </div>
              </div>
            );
          })}
        </div>
      </Accordion>
    </div>
  );
};
