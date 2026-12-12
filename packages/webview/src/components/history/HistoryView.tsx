import { ArrowLeft, ChevronLeft, ChevronRight, Folder, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { HistoryCard } from '@pi-code/webview/components/history/HistoryCard';
import { HistoryFilter } from '@pi-code/webview/components/history/HistoryFilter';
import { Accordion } from '@pi-code/webview/components/shared/Accordion';
import { ConfirmDialog, DELETE_TASK_DESCRIPTION, DELETE_TASK_TITLE } from '@pi-code/webview/components/shared/ConfirmDialog';
import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { Dispatch, FC, SetStateAction } from 'react';
import type { HistoryItem } from '@pi-code/shared/core/protocol';
import type { UseHistoryFilterReturn } from '@pi-code/webview/components/history/hooks/useHistoryFilter';

const PAGE_BUTTON_CLASS = 'icon-button disabled:opacity-40 disabled:pointer-events-none transition-colors';

interface HistoryViewProps {
  readonly filter: UseHistoryFilterReturn;
  readonly onSelectTask: (item: HistoryItem) => void;
  readonly onDone: () => void;
  readonly onViewRaw: (path: string) => void;
  readonly onExport: (item: HistoryItem) => void;
  readonly isSelectionMode: boolean;
  readonly setIsSelectionMode: Dispatch<SetStateAction<boolean>>;
  readonly selectedPaths: string[];
  readonly setSelectedPaths: Dispatch<SetStateAction<string[]>>;
}

export const HistoryView: FC<HistoryViewProps> = ({
  filter,
  onSelectTask,
  onDone,
  onViewRaw,
  onExport,
  isSelectionMode,
  setIsSelectionMode,
  selectedPaths,
  setSelectedPaths,
}) => {
  const deleteSessions = useChatStore((state) => state.deleteSessions);
  const [deleteConfirmPaths, setDeleteConfirmPaths] = useState<string[] | null>(null);

  const { searchQuery, setSearchQuery, sortBy, setSortBy, currentPage, setCurrentPage, totalPages, filteredHistory, paginatedItems } = filter;

  const onToggleSelectionMode = (): void => setIsSelectionMode((prev) => !prev);

  const handleToggleSelection = (path: string): void => {
    setSelectedPaths((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
  };

  const isAllPageSelected = paginatedItems.length > 0 && paginatedItems.every((item) => selectedPaths.includes(item.path));

  const handleSelectAllPage = (): void => {
    const pagePaths = paginatedItems.map((item) => item.path);

    if (isAllPageSelected) {
      setSelectedPaths((prev) => prev.filter((p) => !pagePaths.includes(p)));
    } else {
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...pagePaths])));
    }
  };

  const handleDeleteSingle = (path: string): void => {
    setDeleteConfirmPaths([path]);
  };

  const handleConfirmDelete = (): void => {
    if (deleteConfirmPaths) {
      deleteSessions(deleteConfirmPaths);
      const deletedPathsSet = new Set(deleteConfirmPaths);
      setSelectedPaths((prev) => prev.filter((p) => !deletedPathsSet.has(p)));
      if (deleteConfirmPaths.length > 1) {
        setIsSelectionMode(false);
      }
    }
    setDeleteConfirmPaths(null);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden w-full h-full">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-3 border-b border-vscode-panel-border/40 shrink-0">
        <Tooltip content="Back to chat" side="bottom">
          <button onClick={onDone} className="icon-button transition-colors">
            <ArrowLeft size={16} />
          </button>
        </Tooltip>
        <span className="font-semibold text-sm text-vscode-foreground">Task History</span>
        <span className="ml-auto text-muted font-mono">
          {filteredHistory.length} task{filteredHistory.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Filter Bar */}
      <HistoryFilter
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        sortBy={sortBy}
        onSortChange={setSortBy}
        isSelectionMode={isSelectionMode}
        onToggleSelectionMode={onToggleSelectionMode}
      />

      {/* Selection Bar */}
      <Accordion open={isSelectionMode} className="shrink-0">
        <div className="px-4 py-2 bg-vscode-infoBackground/20 border-b border-vscode-panel-border/30 flex items-center justify-between text-xs shrink-0">
          <div className="flex items-center gap-2">
            <button onClick={handleSelectAllPage} className="text-button text-vscode-textLink-foreground hover:underline font-medium">
              {isAllPageSelected ? 'Deselect Page' : 'Select Page'}
            </button>
            <span className="text-vscode-descriptionForeground">|</span>
            <span className="text-vscode-foreground font-medium">{selectedPaths.length} selected</span>
          </div>

          <div className="flex gap-1.5">
            <button
              onClick={() => {
                setSelectedPaths([]);
                setIsSelectionMode(false);
              }}
              className="px-2 py-1 bg-transparent hover:bg-vscode-list-hoverBackground border border-vscode-panel-border/50 rounded cursor-pointer text-vscode-foreground font-medium text-xs"
            >
              Cancel
            </button>
            <button
              disabled={selectedPaths.length === 0}
              onClick={() => setDeleteConfirmPaths(selectedPaths)}
              className="px-2 py-1 bg-vscode-errorForeground/90 hover:bg-vscode-errorForeground text-white border-none rounded cursor-pointer font-medium text-xs flex items-center gap-1 disabled:opacity-50 disabled:pointer-events-none"
            >
              <Trash2 size={12} />
              Delete Selected
            </button>
          </div>
        </div>
      </Accordion>

      {/* List Container */}
      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
        {paginatedItems.length > 0 ? (
          paginatedItems.map((item) => (
            <HistoryCard
              key={item.id}
              item={item}
              isSelected={selectedPaths.includes(item.path)}
              isSelectionMode={isSelectionMode}
              onClick={() => (isSelectionMode ? handleToggleSelection(item.path) : onSelectTask(item))}
              onToggleSelect={handleToggleSelection}
              onDelete={handleDeleteSingle}
              onViewRaw={onViewRaw}
              onExport={onExport}
            />
          ))
        ) : (
          <div className="flex flex-col items-center justify-center py-12 text-center text-muted gap-2">
            <Folder size={24} className="opacity-40" />
            <span>No task history found</span>
          </div>
        )}
      </div>

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="px-4 pt-2 pb-3.5 border-t border-vscode-panel-border/40 bg-vscode-editor-background/20 flex items-center justify-between shrink-0 select-none">
          <Tooltip content="Previous page">
            <button disabled={currentPage === 1} onClick={() => setCurrentPage(currentPage - 1)} className={PAGE_BUTTON_CLASS}>
              <ChevronLeft size={16} />
            </button>
          </Tooltip>

          <span className="text-muted">
            Page {currentPage} of {totalPages}
          </span>

          <Tooltip content="Next page">
            <button disabled={currentPage === totalPages} onClick={() => setCurrentPage(currentPage + 1)} className={PAGE_BUTTON_CLASS}>
              <ChevronRight size={16} />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Confirmation Dialog */}
      <ConfirmDialog
        isOpen={deleteConfirmPaths !== null}
        title={deleteConfirmPaths && deleteConfirmPaths.length > 1 ? 'Delete Tasks' : DELETE_TASK_TITLE}
        description={
          deleteConfirmPaths && deleteConfirmPaths.length > 1
            ? `Are you sure you want to delete ${deleteConfirmPaths.length} selected tasks?`
            : DELETE_TASK_DESCRIPTION
        }
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteConfirmPaths(null)}
      />
    </div>
  );
};
