import { useMemo, useState } from 'react';

import { HistoryCard } from '@pi-code/webview/components/history/HistoryCard';
import { ConfirmDialog, DELETE_TASK_DESCRIPTION, DELETE_TASK_TITLE } from '@pi-code/webview/components/shared/ConfirmDialog';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { FC } from 'react';
import type { HistoryItem } from '@pi-code/shared/core/protocol';

interface HistoryPreviewProps {
  readonly history: HistoryItem[];
  readonly onSelectTask: (item: HistoryItem) => void;
  readonly onViewAllHistory: () => void;
}

export const HistoryPreview: FC<HistoryPreviewProps> = ({ history, onSelectTask, onViewAllHistory }) => {
  const deleteSessions = useChatStore((state) => state.deleteSessions);
  const [deleteConfirmPath, setDeleteConfirmPath] = useState<string | null>(null);

  // History streams in batches that are newest-first only within each batch,
  // so arrival order is not recency order. Sort a copy here; the memoized
  // history identity keeps this from re-running on unrelated renders.
  const recentTasks = useMemo(() => [...history].sort((a, b) => b.timestamp - a.timestamp).slice(0, 3), [history]);

  return (
    <div className="flex flex-col gap-1 mt-4">
      <div className="flex flex-wrap items-center justify-between mt-2 mb-2">
        <h2 className="font-semibold text-lg grow m-0 text-vscode-foreground">Recent Tasks</h2>
        <button onClick={onViewAllHistory} className="text-button text-muted hover:text-vscode-textLink-foreground">
          View All History
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {recentTasks.map((item) => (
          <HistoryCard key={item.id} item={item} onClick={() => onSelectTask(item)} onDelete={(path) => setDeleteConfirmPath(path)} />
        ))}
      </div>

      <ConfirmDialog
        isOpen={deleteConfirmPath !== null}
        title={DELETE_TASK_TITLE}
        description={DELETE_TASK_DESCRIPTION}
        onConfirm={() => {
          if (deleteConfirmPath) {
            deleteSessions([deleteConfirmPath]);
          }
          setDeleteConfirmPath(null);
        }}
        onCancel={() => setDeleteConfirmPath(null)}
      />
    </div>
  );
};
