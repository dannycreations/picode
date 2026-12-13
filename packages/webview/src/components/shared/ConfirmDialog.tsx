import { cn } from 'cn';
import { X } from 'lucide-react';
import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';

import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';

import type { FC } from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: 'secondary' | 'danger';
}

const DELETE_TASK_TITLE = 'Delete Task';
const DELETE_TASK_DESCRIPTION = 'Are you sure you want to delete this task?';

interface ConfirmDialogProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly description: string;
  readonly warningText?: string;
  readonly confirmLabel?: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

const useModalKeyboard = ({ isOpen, onEscape, onEnter }: { isOpen: boolean; onEscape?: () => void; onEnter?: () => void }) => {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger 'Enter' confirm if user is focusing an input/textarea
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (e.key === 'Escape' && onEscape) {
        e.preventDefault();
        onEscape();
      } else if (e.key === 'Enter' && onEnter && !isInput) {
        e.preventDefault();
        onEnter();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onEscape, onEnter]);
};

const Button: FC<ButtonProps> = ({ variant = 'secondary', children, className = '', disabled, ...props }) => {
  const baseStyles =
    'px-3 py-1.5 text-xs font-semibold rounded cursor-pointer transition-colors border flex items-center justify-center gap-2 select-none disabled:opacity-50 disabled:cursor-not-allowed';

  const variants = {
    secondary: 'bg-transparent hover:bg-vscode-list-hoverBackground border-vscode-panel-border/50 text-vscode-foreground',
    danger: 'bg-vscode-errorForeground/90 hover:bg-vscode-errorForeground text-white border-transparent',
  };

  return (
    <button disabled={disabled} className={cn(baseStyles, variants[variant], className)} {...props}>
      {children}
    </button>
  );
};

export const ConfirmDialog: FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  description,
  warningText = 'This action cannot be undone. Please confirm you want to continue.',
  confirmLabel = 'Delete',
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const descriptionId = useId();

  useModalKeyboard({ isOpen, onEscape: onCancel, onEnter: onConfirm });

  return createPortal(
    <div
      className={cn('modal-overlay transition-opacity duration-150', isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none')}
      inert={!isOpen}
      aria-hidden={!isOpen}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={cn(
          'bg-vscode-editor-background border border-vscode-panel-border rounded-md w-full max-w-md overflow-hidden flex flex-col shadow-xl transition-all duration-150',
          isOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0',
        )}
      >
        <div className="px-4 py-3 bg-vscode-sideBarSectionHeader-background border-b border-vscode-panel-border/50 flex justify-between items-center">
          <h3 id={titleId} className="font-semibold text-xs uppercase tracking-wider text-vscode-foreground m-0">
            {title}
          </h3>
          <Tooltip content="Close dialog" side="left">
            <button onClick={onCancel} className="icon-button">
              <X size={14} />
            </button>
          </Tooltip>
        </div>

        <div className="p-4 flex flex-col gap-3 text-xs leading-relaxed text-vscode-foreground">
          <p id={descriptionId} className="m-0 text-vscode-foreground">
            {description}
          </p>

          {warningText && (
            <div className="text-vscode-errorForeground bg-vscode-input-background p-3 rounded border border-vscode-panel-border/50 text-xs">
              {warningText}
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-vscode-sideBarSectionHeader-background/50 border-t border-vscode-panel-border/50 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

interface DeleteTasksDialogProps {
  readonly paths: readonly string[] | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export const DeleteTasksDialog: FC<DeleteTasksDialogProps> = ({ paths, onConfirm, onCancel }) => {
  return (
    <ConfirmDialog
      isOpen={paths !== null}
      title={paths && paths.length > 1 ? 'Delete Tasks' : DELETE_TASK_TITLE}
      description={paths && paths.length > 1 ? `Are you sure you want to delete ${paths.length} selected tasks?` : DELETE_TASK_DESCRIPTION}
      onConfirm={() => {
        onConfirm();
        onCancel();
      }}
      onCancel={onCancel}
    />
  );
};
