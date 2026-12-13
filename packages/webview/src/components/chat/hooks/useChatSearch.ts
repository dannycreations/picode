import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { countOccurrences } from '@pi-code/shared/utilities/common';
import { SEARCH_HIT_ACTIVE_CLASS } from '@pi-code/webview/components/shared/Highlight';
import { getQuestionView } from '@pi-code/webview/helpers/questions';

import type { ChatMessage } from '@pi-code/shared/core/types';
import type { SearchContext } from '@pi-code/webview/components/shared/Highlight';

export interface UseChatSearchReturn {
  readonly searchOpen: boolean;
  readonly openSearch: () => void;
  readonly closeSearch: () => void;
  readonly searchQuery: string;
  readonly setSearchQuery: (query: string) => void;
  readonly totalMatches: number;
  readonly activeMatch: number;
  readonly searchContexts: SearchContext[];
  readonly goToMatch: (direction: 1 | -1) => void;
}

export function resolveActiveMatch(selection: { readonly query: string; readonly index: number }, query: string, totalMatches: number): number {
  if (selection.query === query && selection.index >= 0 && selection.index < totalMatches) return selection.index;
  return totalMatches > 0 ? 0 : -1;
}

export function getMessageSearchText(message: ChatMessage): string {
  switch (message.sender) {
    case 'assistant': {
      const parts: string[] = [];
      if (message.reasoning) parts.push(message.reasoning);
      if (message.text) parts.push(message.text);
      return parts.join('\n');
    }
    case 'tool': {
      // Only ask_question tool rows receive search highlighting (every other
      // tool renders through ToolMessage, which gets no search context), so
      // counting the others would send navigation to unhighlighted rows.
      if (message.toolName !== 'ask_question') return '';
      const view = getQuestionView(message);
      return [view.question, view.answer].filter(Boolean).join('\n');
    }
    case 'error':
      return message.errorMessage || message.text || '';
    // An API request row draws fixed labels rather than its message text, so
    // counting it would send navigation to a row with nothing to highlight.
    case 'api_request':
      return '';
    default:
      return message.text || '';
  }
}

export function useChatSearch(renderItems: readonly ChatMessage[], scrollToRow: (index: number) => void): UseChatSearchReturn {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // The match the user navigated to, tagged with the query it belongs to. The
  // effective match is derived from it below, so matches streaming in (or a
  // shrinking transcript) never need an effect to resync navigation state.
  const [matchSelection, setMatchSelection] = useState({ query: '', index: -1 });

  const { matchCounts, totalMatches, globalOffsets } = useMemo(() => {
    if (!searchQuery) return { matchCounts: [] as number[], totalMatches: 0, globalOffsets: [] as number[] };
    const counts = renderItems.map((message) => countOccurrences(getMessageSearchText(message), searchQuery));
    const offsets: number[] = [];
    let total = 0;
    for (const count of counts) {
      offsets.push(total);
      total += count;
    }
    return { matchCounts: counts, totalMatches: total, globalOffsets: offsets };
  }, [renderItems, searchQuery]);

  const activeMatch = resolveActiveMatch(matchSelection, searchQuery, totalMatches);

  // Per-row search context, built once per search state rather than inside the
  // virtualizer map. A fresh object literal per row would give every visible
  // ChatBody a new identity each render and defeat its memo.
  const isSearching = searchOpen && searchQuery !== '';
  // The context of a row has to survive a re-render so the memoised chat body
  // can keep the row it already drew. Each entry carries the query, the offset
  // and the active index it was built for, so an entry left over from an
  // earlier search is rebuilt rather than reused.
  const searchContextCache = useRef(new Map<string, SearchContext>());

  const searchContexts = useMemo(() => {
    if (!isSearching) return [];

    const cache = searchContextCache.current;
    const contexts: SearchContext[] = [];
    const live = new Set<string>();
    for (let index = 0; index < renderItems.length; index++) {
      const message = renderItems[index];
      live.add(message.id);
      const globalOffset = globalOffsets[index];
      // Only the row that holds the active match carries the global index.
      // Every other row resolves to "no active match" either way, so giving
      // it -1 keeps its context stable across a navigation and lets the
      // memoised row keep the one it already drew.
      const activeIndex = activeMatch >= globalOffset && activeMatch < globalOffset + matchCounts[index] ? activeMatch : -1;
      const cached = cache.get(message.id);
      if (cached && cached.query === searchQuery && cached.globalOffset === globalOffset && cached.activeIndex === activeIndex) {
        contexts.push(cached);
        continue;
      }
      const context: SearchContext = { query: searchQuery, globalOffset, activeIndex };
      cache.set(message.id, context);
      contexts.push(context);
    }
    // Rows that left the transcript leave the cache with them, so the cache
    // never holds more than the transcript it describes.
    for (const id of cache.keys()) {
      if (!live.has(id)) cache.delete(id);
    }
    return contexts;
  }, [isSearching, searchQuery, renderItems, globalOffsets, matchCounts, activeMatch]);

  // The row that holds the active match. The contexts already carry the global
  // index of the match they hold, so the row falls out of them. Resolving it
  // here keeps the scroll effect below tied to the row rather than to the match
  // counts, which change on every streamed token.
  const activeMatchRow = useMemo(
    () => (activeMatch < 0 ? -1 : searchContexts.findIndex((context) => context.activeIndex === activeMatch)),
    [searchContexts, activeMatch],
  );

  const goToMatch = useCallback(
    (direction: 1 | -1) => {
      if (totalMatches === 0) {
        setMatchSelection({ query: searchQuery, index: -1 });
        return;
      }
      const base = activeMatch < 0 ? 0 : activeMatch;
      setMatchSelection({ query: searchQuery, index: (base + direction + totalMatches) % totalMatches });
    },
    [activeMatch, searchQuery, totalMatches],
  );

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setMatchSelection({ query: '', index: -1 });
  }, []);

  const openSearch = useCallback((): void => {
    setSearchOpen(true);
  }, []);

  useEffect(() => {
    if (activeMatchRow < 0) return;

    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      scrollToRow(activeMatchRow);
      innerRaf = requestAnimationFrame(() => {
        document.querySelector(`.${SEARCH_HIT_ACTIVE_CLASS}`)?.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
    });
    return () => {
      cancelAnimationFrame(outerRaf);
      if (innerRaf) cancelAnimationFrame(innerRaf);
    };
  }, [activeMatchRow, scrollToRow]);

  return { searchOpen, openSearch, closeSearch, searchQuery, setSearchQuery, totalMatches, activeMatch, searchContexts, goToMatch };
}
