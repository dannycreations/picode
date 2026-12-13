import { useCallback, useMemo, useState } from 'react';

import { containsIgnoreCase } from '@pi-code/shared/utilities/common';

import type { Dispatch, SetStateAction } from 'react';
import type { HistoryItem } from '@pi-code/shared/core/protocol';

export type SortOption = 'newest' | 'oldest' | 'alphabetical';

export interface UseHistoryFilterReturn {
  readonly searchQuery: string;
  readonly setSearchQuery: Dispatch<SetStateAction<string>>;
  readonly sortBy: SortOption;
  readonly setSortBy: Dispatch<SetStateAction<SortOption>>;
  readonly currentPage: number;
  readonly setCurrentPage: Dispatch<SetStateAction<number>>;
  readonly totalPages: number;
  readonly filteredHistory: HistoryItem[];
  readonly paginatedItems: HistoryItem[];
  readonly isSelectionMode: boolean;
  readonly setIsSelectionMode: Dispatch<SetStateAction<boolean>>;
  readonly selectedPaths: string[];
  readonly setSelectedPaths: Dispatch<SetStateAction<string[]>>;
  readonly reset: () => void;
}

export const useHistoryFilter = (history: HistoryItem[], itemsPerPage: number): UseHistoryFilterReturn => {
  const [searchQuery, setSearchQueryState] = useState('');
  const [sortBy, setSortByState] = useState<SortOption>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  // Selection lives with the filter so it survives switching to a task and
  // back, and `reset` clears it together with the rest of the list state.
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);

  // Changing the query or sort restarts pagination in the setter itself, so
  // no effect has to chase the state after the fact.
  const setSearchQuery = useCallback<Dispatch<SetStateAction<string>>>((action) => {
    setSearchQueryState(action);
    setCurrentPage(1);
  }, []);
  const setSortBy = useCallback<Dispatch<SetStateAction<SortOption>>>((action) => {
    setSortByState(action);
    setCurrentPage(1);
  }, []);

  // Filter and sort items
  const filteredHistory = useMemo(() => {
    let result = [...history];

    const query = searchQuery.trim();
    if (query) {
      result = result.filter((item) => containsIgnoreCase(item.task, query));
    }

    result.sort((a, b) => {
      if (sortBy === 'newest') return b.timestamp - a.timestamp;
      if (sortBy === 'oldest') return a.timestamp - b.timestamp;
      return a.task.localeCompare(b.task);
    });

    return result;
  }, [history, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredHistory.length / itemsPerPage));

  // After deletion shrinks the list, the stored page can point past the end;
  // clamp it at derivation so a now-empty page never replaces a populated one.
  const effectivePage = Math.min(currentPage, totalPages);

  // Clears every list state at once, for when the view is left entirely
  // rather than merely filtered or re-sorted.
  const reset = useCallback((): void => {
    setSearchQuery('');
    setSortBy('newest');
    setCurrentPage(1);
    setIsSelectionMode(false);
    setSelectedPaths([]);
  }, []);

  const paginatedItems = useMemo(() => {
    const startIndex = (effectivePage - 1) * itemsPerPage;
    return filteredHistory.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredHistory, effectivePage, itemsPerPage]);

  return {
    searchQuery,
    setSearchQuery,
    sortBy,
    setSortBy,
    currentPage: effectivePage,
    setCurrentPage,
    totalPages,
    filteredHistory,
    paginatedItems,
    isSelectionMode,
    setIsSelectionMode,
    selectedPaths,
    setSelectedPaths,
    reset,
  };
};
