import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  applyMention,
  applyTag,
  readMentionQuery,
  readTagQuery,
  toCommitTagItem,
  WORKING_CHANGES_ITEM,
} from '@pi-code/webview/components/chat/helpers/mention';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { ChangeEvent, Dispatch, KeyboardEvent, RefObject, SetStateAction } from 'react';
import type { WebviewToExtensionMessage } from '@pi-code/shared/core/protocol';
import type { CommitTagItem } from '@pi-code/webview/components/chat/helpers/mention';

interface UseSuggestionProps<T> {
  readonly value: string;
  readonly setValue: (value: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  // Returns the active token's search text, or null when the caret is not
  // inside a token (so the menu can stay closed and free up Enter to send).
  readonly readQuery: (value: string, caret: number) => string | null;
  // Turns the chosen item into the text+caret to insert.
  readonly applyInsertion: (value: string, caret: number, item: T) => { readonly text: string; readonly caret: number };
  // Resolves the candidates for the active query. Adapters backed by external
  // state (mentions) return a closure over that state; it must change identity
  // whenever the underlying results change.
  readonly resolveItems: (query: string) => readonly T[];
}

export interface UseSuggestionReturn<T> {
  readonly isOpen: boolean;
  readonly items: readonly T[];
  readonly query: string | null;
  readonly selectedIndex: number;
  readonly setSelectedIndex: Dispatch<SetStateAction<number>>;
  readonly select: (item: T) => void;
  readonly close: () => void;
  readonly handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  readonly handleChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  readonly syncCaret: () => void;
}

export const useSuggestion = <T>(props: UseSuggestionProps<T>): UseSuggestionReturn<T> => {
  const { value, setValue, textareaRef, readQuery, applyInsertion, resolveItems } = props;

  const [caret, setCaret] = useState(0);
  const [isDismissed, setIsDismissed] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Bumped on every accepted completion so the caret is restored even when the
  // inserted text happens to equal what was already there.
  const [caretRequest, setCaretRequest] = useState(0);
  const pendingCaretRef = useRef<number | null>(null);

  const query = useMemo(() => readQuery(value, Math.min(caret, value.length)), [value, caret, readQuery]);

  const items = useMemo<readonly T[]>(() => (query !== null ? resolveItems(query) : []), [resolveItems, query]);

  const isOpen = !isDismissed && query !== null && items.length > 0;

  // Only a new query invalidates the highlight. Mention and commit results are
  // fetched asynchronously, so the candidate list is rebuilt on every response;
  // resetting on that identity pulled the highlight back to the first row while
  // the pointer still rested on the row below it.
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // A list that shrank leaves the highlight past its end, where Enter stops
  // being a completion and sends the message instead.
  useEffect(() => {
    setSelectedIndex((previous) => Math.min(previous, Math.max(items.length - 1, 0)));
  }, [items.length]);

  useLayoutEffect(() => {
    const target = pendingCaretRef.current;
    if (target === null) return;
    pendingCaretRef.current = null;

    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.focus();
    textarea.setSelectionRange(target, target);
  }, [caretRequest, textareaRef]);

  const select = useCallback(
    (item: T) => {
      const insertion = applyInsertion(value, caret, item);

      pendingCaretRef.current = insertion.caret;
      setCaretRequest((previous) => previous + 1);
      setValue(insertion.text);
      setCaret(insertion.caret);
    },
    [applyInsertion, value, caret, setValue],
  );

  // Escape dismisses the picker; typing revives it again.
  const close = useCallback(() => setIsDismissed(true), []);

  const syncCaret = useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea) setCaret(textarea.selectionStart ?? 0);
  }, [textareaRef]);

  const handleChange = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setIsDismissed(false);
    setCaret(event.target.selectionStart ?? event.target.value.length);
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!isOpen) return false;

      switch (event.key) {
        case 'Escape': {
          event.preventDefault();
          event.stopPropagation();
          close();
          return true;
        }
        case 'ArrowUp':
        case 'ArrowDown': {
          event.preventDefault();
          const direction = event.key === 'ArrowDown' ? 1 : -1;
          setSelectedIndex((previous) => (previous + direction + items.length) % items.length);
          return true;
        }
        case 'Enter':
        case 'Tab': {
          // Shift+Enter inserts a newline and Shift+Tab moves focus.
          if (event.shiftKey) return false;

          const item = items[selectedIndex];
          if (!item) return false;

          event.preventDefault();
          select(item);
          return true;
        }
        default:
          return false;
      }
    },
    [isOpen, items, selectedIndex, close, select],
  );

  return { isOpen, items, query, selectedIndex, setSelectedIndex, select, close, handleKeyDown, handleChange, syncCaret };
};

interface ComposerProps {
  readonly value: string;
  readonly setValue: (value: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
}

const SEARCH_DEBOUNCE_MS = 200;

const useDebouncedSearch = (query: string | null, type: 'search_files' | 'search_commits'): void => {
  useEffect(() => {
    if (query === null) return;
    // The message type is a plain string, so this effect only re-arms when
    // the query itself changes, never on an unrelated re-render.
    const message: WebviewToExtensionMessage = type === 'search_files' ? { type: 'search_files', query } : { type: 'search_commits', query };
    const handle = setTimeout(() => useChatStore.getState().send(message), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [query, type]);
};

export const useChatMention = ({ value, setValue, textareaRef }: ComposerProps): UseSuggestionReturn<string> => {
  const searchResults = useChatStore((state) => state.searchResults);

  // Results arrive asynchronously through the store and are tagged with the
  // query they answer, so a reply that lands after the box moved on to a new
  // query never shows under the new one.
  const resolveResults = useCallback((query: string) => (searchResults?.query === query ? searchResults.paths : []), [searchResults]);

  const suggestion = useSuggestion<string>({
    value,
    setValue,
    textareaRef,
    readQuery: readMentionQuery,
    applyInsertion: applyMention,
    resolveItems: resolveResults,
  });

  useDebouncedSearch(suggestion.query, 'search_files');

  return suggestion;
};

export const useChatTag = ({ value, setValue, textareaRef }: ComposerProps): UseSuggestionReturn<CommitTagItem> => {
  const commitResults = useChatStore((state) => state.commitResults);

  // Results are tagged with their query: until this query's response lands
  // the tag does not match, no items are offered, and the menu stays closed
  // instead of showing the previous query's list.
  const resolveItems = useCallback(
    (query: string) => (commitResults?.query === query ? [WORKING_CHANGES_ITEM, ...commitResults.commits.map(toCommitTagItem)] : []),
    [commitResults],
  );

  const suggestion = useSuggestion<CommitTagItem>({
    value,
    setValue,
    textareaRef,
    readQuery: readTagQuery,
    applyInsertion: (text, caret, item) => applyTag(text, caret, item.value),
    resolveItems,
  });

  useDebouncedSearch(suggestion.query, 'search_commits');

  return suggestion;
};
