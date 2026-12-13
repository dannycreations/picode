import { cn } from 'cn';
import mermaid from 'mermaid-compact';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { logger } from '@pi-code/shared/core/logger';
import { ensureMermaidInitialized, svgToPng } from '@pi-code/webview/components/chat/markdown/helpers/mermaid';
import { MermaidModal } from '@pi-code/webview/components/chat/markdown/MermaidModal';
import { Accordion } from '@pi-code/webview/components/shared/Accordion';
import { CopyButton } from '@pi-code/webview/components/shared/CopyButton';
import { IconButton } from '@pi-code/webview/components/shared/IconButton';
import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';
import { useInViewport } from '@pi-code/webview/hooks/useInViewport';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { FC, MouseEvent } from 'react';
import type { ViewMode } from '@pi-code/webview/components/chat/markdown/MermaidModal';

interface MermaidBlockProps {
  readonly code: string;
}

const RENDER_DEBOUNCE_MS = 500;

export const MermaidBlock: FC<MermaidBlockProps> = ({ code }) => {
  const [modalMode, setModalMode] = useState<ViewMode | null>(null);
  const [isErrorExpanded, setIsErrorExpanded] = useState(false);
  const [svgContent, setSvgContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { ref: rootRef, hasBeenVisible } = useInViewport<HTMLDivElement>();

  useEffect(() => {
    // The error belongs to the previous code, so it is cleared as soon as the
    // new code starts loading.
    setError(null);
    if (!hasBeenVisible) return;
    setIsLoading(true);

    let cancelled = false;
    const timer = setTimeout(() => {
      ensureMermaidInitialized();
      const id = `mermaid-${Math.random().toString(36).substring(2)}`;
      mermaid
        .render(id, code)
        .then(({ svg }) => {
          if (cancelled) return;
          setSvgContent(svg);
        })
        .catch((err) => {
          if (cancelled) return;
          logger.warn('Mermaid parse/render failed:', err);
          setError(err instanceof Error ? err.message : 'Mermaid render error');
        })
        .finally(() => {
          if (!cancelled) setIsLoading(false);
        });
    }, RENDER_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, hasBeenVisible]);

  const openModal = (mode: ViewMode): void => {
    setModalMode(mode);
  };

  const handleSave = async (e: MouseEvent) => {
    e.stopPropagation();
    const svgEl = rootRef.current?.querySelector('svg');
    if (!svgEl) return;

    try {
      const dataUrl = await svgToPng(svgEl);
      useChatStore.getState().send({ type: 'save_image', dataUrl, filename: 'mermaid-diagram.png' });
    } catch (err) {
      logger.error('Error saving image:', err);
    }
  };

  return (
    <div ref={rootRef} className="relative my-2 select-none">
      {isLoading && <div className="py-2 text-vscode-descriptionForeground italic text-xs">Loading diagram...</div>}

      {error ? (
        <div className="mt-0 overflow-hidden mb-2 border border-vscode-editorGroup-border rounded">
          <div
            className={cn(
              'p-2 bg-vscode-editor-background flex items-center justify-between cursor-pointer',
              isErrorExpanded ? 'border-b border-vscode-editorGroup-border' : '',
            )}
            onClick={() => setIsErrorExpanded(!isErrorExpanded)}
          >
            <div className="flex items-center gap-2 flex-grow">
              <span className="codicon codicon-warning text-vscode-editorWarning-foreground text-sm shrink-0" />
              <span className="font-bold text-xs text-vscode-editor-foreground">Mermaid render error</span>
            </div>
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <Tooltip content="Copy diagram code">
                <CopyButton text={code} />
              </Tooltip>
              <span
                className={cn('codicon cursor-pointer', `codicon-chevron-${isErrorExpanded ? 'up' : 'down'}`, 'text-xs')}
                title={isErrorExpanded ? 'Collapse' : 'Expand'}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsErrorExpanded(!isErrorExpanded);
                }}
              />
            </div>
          </div>
          <Accordion open={isErrorExpanded}>
            <div className="p-2 bg-vscode-editor-background text-muted flex flex-col gap-2">
              <div className="font-mono text-vscode-errorForeground break-words">{error}</div>
              <pre className="p-2 rounded bg-vscode-textCodeBlock-background text-xs overflow-x-auto font-mono text-vscode-editor-foreground">
                <code>{code}</code>
              </pre>
            </div>
          </Accordion>
        </div>
      ) : (
        <div className="group relative w-full border border-vscode-editorGroup-border/40 rounded bg-vscode-editor-background overflow-hidden">
          <div
            className={cn(
              'min-h-[20px] transition-opacity duration-200 cursor-pointer flex justify-center max-h-[300px] p-4 w-full',
              isLoading ? 'opacity-30' : 'opacity-100',
            )}
            onClick={() => openModal('diagram')}
            dangerouslySetInnerHTML={{ __html: svgContent }}
          />

          {!isLoading && (
            <div className="hidden group-hover:flex absolute bottom-2 right-2 gap-1 bg-vscode-editor-background/90 border border-vscode-editorGroup-border rounded p-0.5 z-10">
              <IconButton icon="zoom-in" tooltip="Zoom diagram" onClick={() => openModal('diagram')} />
              <IconButton icon="code" tooltip="View source" onClick={() => openModal('code')} />
              <Tooltip content="Copy source">
                <CopyButton text={code} />
              </Tooltip>
              <IconButton icon="save" tooltip="Save as PNG" onClick={handleSave} />
            </div>
          )}
        </div>
      )}

      {modalMode &&
        createPortal(
          <MermaidModal code={code} svgContent={svgContent} initialViewMode={modalMode} onClose={() => setModalMode(null)} onSave={handleSave} />,
          document.body,
        )}
    </div>
  );
};
