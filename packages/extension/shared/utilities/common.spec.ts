import { describe, expect, it } from 'vitest';

import {
  containsIgnoreCase,
  countOccurrences,
  DEFAULT_CONTEXT_LIMIT,
  elapsedSeconds,
  findReplaceableFailedRequest,
  hasVisibleOutput,
  relativeToWorkspace,
  resolveContextLimit,
  setBounded,
  splitOnOccurrences,
  standardizePath,
  toolResultFields,
} from '@pi-code/shared/utilities/common';

import type { ChatMessage } from '@pi-code/shared/core/types';

describe('splitOnOccurrences', () => {
  it('returns one unmatched segment when nothing matches', () => {
    expect(splitOnOccurrences('abc', 'x')).toEqual([{ text: 'abc', matchIndex: null }]);
  });

  it('returns the whole text as a single match', () => {
    expect(splitOnOccurrences('@foo', '@foo')).toEqual([{ text: '@foo', matchIndex: 0 }]);
  });

  it('interleaves plain and matched segments with ordinals', () => {
    expect(splitOnOccurrences('a cat and a cat', 'cat')).toEqual([
      { text: 'a ', matchIndex: null },
      { text: 'cat', matchIndex: 0 },
      { text: ' and a ', matchIndex: null },
      { text: 'cat', matchIndex: 1 },
    ]);
  });

  it('matches case-insensitively by default but keeps the original casing', () => {
    expect(splitOnOccurrences('Foo bar FOO', 'foo')).toEqual([
      { text: 'Foo', matchIndex: 0 },
      { text: ' bar ', matchIndex: null },
      { text: 'FOO', matchIndex: 1 },
    ]);
  });

  it('handles adjacent matches without empty gaps', () => {
    expect(splitOnOccurrences('aa', 'a')).toEqual([
      { text: 'a', matchIndex: 0 },
      { text: 'a', matchIndex: 1 },
    ]);
  });

  it('treats an empty needle as no match', () => {
    expect(splitOnOccurrences('abc', '')).toEqual([{ text: 'abc', matchIndex: null }]);
  });
});

describe('elapsedSeconds', () => {
  it('rounds a millisecond span to whole seconds', () => {
    expect(elapsedSeconds(0, 1499)).toBe(1);
    expect(elapsedSeconds(0, 1500)).toBe(2);
  });

  it('clamps a negative span to zero', () => {
    expect(elapsedSeconds(1000, 0)).toBe(0);
  });
});

describe('setBounded', () => {
  it('evicts the oldest entry when a new key exceeds the limit', () => {
    const cache = new Map<string, number>();
    setBounded(cache, 'a', 1, 2);
    setBounded(cache, 'b', 2, 2);
    setBounded(cache, 'c', 3, 2);
    expect([...cache.keys()]).toEqual(['b', 'c']);
  });

  it('keeps every entry when an existing key is updated at the limit', () => {
    const cache = new Map<string, number>();
    setBounded(cache, 'a', 1, 2);
    setBounded(cache, 'b', 2, 2);
    setBounded(cache, 'a', 10, 2);
    expect([...cache.entries()]).toEqual([
      ['a', 10],
      ['b', 2],
    ]);
  });
});

describe('resolveContextLimit', () => {
  it('uses the reported window when present', () => {
    expect(resolveContextLimit(40_000)).toBe(40_000);
  });

  it('falls back to the shared default budget', () => {
    expect(resolveContextLimit(undefined)).toBe(DEFAULT_CONTEXT_LIMIT);
  });
});

describe('findReplaceableFailedRequest', () => {
  const failed = (id: string): ChatMessage => ({
    id,
    sender: 'api_request',
    text: 'API Request',
    timestamp: 1,
    toolStatus: 'denied',
    errorMessage: 'overloaded',
  });

  it('returns undefined with no messages', () => {
    expect(findReplaceableFailedRequest([])).toBeUndefined();
  });

  it('returns the failed request when only an empty assistant reply follows it', () => {
    const messages: ChatMessage[] = [failed('r1'), { id: 'a1', sender: 'assistant', text: '', timestamp: 2 }];
    expect(findReplaceableFailedRequest(messages)).toBe(0);
  });

  it('returns undefined once visible assistant output follows the failure', () => {
    const messages: ChatMessage[] = [failed('r1'), { id: 'a1', sender: 'assistant', text: 'partial answer', timestamp: 2 }];
    expect(findReplaceableFailedRequest(messages)).toBeUndefined();
  });

  it('returns undefined when the trailing request did not fail', () => {
    const messages: ChatMessage[] = [{ id: 'r1', sender: 'api_request', text: 'API Request', timestamp: 1, toolStatus: 'completed' }];
    expect(findReplaceableFailedRequest(messages)).toBeUndefined();
  });

  it('stops at an error notice so fatal errors stay visible', () => {
    const messages: ChatMessage[] = [failed('r1'), { id: 'e1', sender: 'error', text: 'fatal', timestamp: 2 }];
    expect(findReplaceableFailedRequest(messages)).toBeUndefined();
  });

  it('skips empty attempts back to the start of the failure chain', () => {
    const messages: ChatMessage[] = [
      failed('r1'),
      { id: 'a1', sender: 'assistant', text: '', timestamp: 2 },
      failed('r2'),
      { id: 'a2', sender: 'assistant', text: '', reasoning: '   ', timestamp: 3 },
    ];
    expect(findReplaceableFailedRequest(messages)).toBe(0);
  });

  it('collapses the chain even when a tool call precedes it', () => {
    const messages: ChatMessage[] = [
      { id: 't1', sender: 'tool', text: 'read_file', timestamp: 1 },
      failed('r1'),
      { id: 'a1', sender: 'assistant', text: '', timestamp: 2 },
    ];
    expect(findReplaceableFailedRequest(messages)).toBe(1);
  });
});

describe('standardizePath', () => {
  it('leaves a POSIX path unchanged', () => {
    expect(standardizePath('/skills/review/SKILL.md')).toBe('/skills/review/SKILL.md');
  });

  it('normalizes backslashes to forward slashes', () => {
    expect(standardizePath('c:\\skills\\review\\SKILL.md')).toBe('/c/skills/review/SKILL.md');
  });

  it('uses the /c/ style for a consistent Windows drive prefix', () => {
    expect(standardizePath('c:/skills/review/SKILL.md')).toBe('/c/skills/review/SKILL.md');
    expect(standardizePath('C:/skills/review/SKILL.md')).toBe('/c/skills/review/SKILL.md');
  });
});

describe('countOccurrences', () => {
  it('counts the occurrences without building the list', () => {
    expect(countOccurrences('a cat and a cat', 'cat')).toBe(2);
    expect(countOccurrences('a cat and a cat', 'dog')).toBe(0);
  });
});

describe('containsIgnoreCase', () => {
  it('finds a needle regardless of case', () => {
    expect(containsIgnoreCase('src/Alpha.ts', 'alpha')).toBe(true);
    expect(containsIgnoreCase('src/Alpha.ts', 'beta')).toBe(false);
  });

  it('treats the needle as a literal', () => {
    expect(containsIgnoreCase('a.b', '.')).toBe(true);
    expect(containsIgnoreCase('axb', '.')).toBe(false);
  });

  it('matches everything for an empty needle', () => {
    expect(containsIgnoreCase('anything', '')).toBe(true);
  });
});

describe('hasVisibleOutput', () => {
  it('accepts text with content', () => {
    expect(hasVisibleOutput({ id: 'a', sender: 'assistant', text: 'H', timestamp: 1 })).toBe(true);
  });

  it('rejects text that is only whitespace', () => {
    expect(hasVisibleOutput({ id: 'a', sender: 'assistant', text: '  \n\t ', timestamp: 1 })).toBe(false);
    expect(hasVisibleOutput({ id: 'a', sender: 'assistant', text: '', timestamp: 1, reasoning: '   ' })).toBe(false);
  });

  it('accepts reasoning on its own', () => {
    expect(hasVisibleOutput({ id: 'a', sender: 'assistant', text: '', timestamp: 1, reasoning: 'thinking' })).toBe(true);
  });
});

describe('toolResultFields', () => {
  const base = { startedAt: 1_000, finishedAt: 4_000 };

  it('maps a cancelled call to cancelled even when it also reports an error', () => {
    expect(toolResultFields({ ...base, cancelled: true, isError: true })).toMatchObject({ toolStatus: 'cancelled' });
  });

  it('maps an errored call to denied and carries the result text as the error', () => {
    expect(toolResultFields({ ...base, isError: true, resultText: 'boom' })).toMatchObject({
      toolStatus: 'denied',
      errorMessage: 'boom',
    });
  });

  it('falls back to the result text and the measured elapsed time', () => {
    expect(toolResultFields({ ...base, resultText: 'done' })).toMatchObject({
      toolStatus: 'completed',
      diff: 'done',
      duration: 3,
    });
  });

  it('prefers tool-reported diff, duration, and exit code', () => {
    expect(toolResultFields({ ...base, diff: 'patch', resultText: 'done', duration: 42, exitCode: 2, priorExitCode: 1 })).toMatchObject({
      diff: 'patch',
      duration: 42,
      exitCode: 2,
    });
  });

  it('keeps the prior exit code when the result reports none', () => {
    expect(toolResultFields({ ...base, priorExitCode: 7 }).exitCode).toBe(7);
  });

  it('leaves duration unset when no span was measured', () => {
    expect(toolResultFields({ resultText: 'done' }).duration).toBeUndefined();
    expect(toolResultFields({ startedAt: 1_000 }).duration).toBeUndefined();
  });
});

describe('relativeToWorkspace', () => {
  it('returns the normalized path when no workspace root is known', () => {
    expect(relativeToWorkspace('c:/abc/def/ghi/tes.txt', '')).toBe('c:/abc/def/ghi/tes.txt');
  });

  it('strips the workspace root to a relative label', () => {
    expect(relativeToWorkspace('c:/abc/def/ghi/tes.txt', 'c:/abc/def')).toBe('ghi/tes.txt');
  });

  it('accepts a trailing slash on the workspace root', () => {
    expect(relativeToWorkspace('c:/abc/def/ghi/tes.txt', 'c:/abc/def/')).toBe('ghi/tes.txt');
  });

  it('normalizes backslash roots and paths', () => {
    expect(relativeToWorkspace('c:\\abc\\def\\ghi\\tes.txt', 'c:\\abc\\def')).toBe('ghi/tes.txt');
  });

  it('matches a Windows drive letter regardless of case', () => {
    expect(relativeToWorkspace('C:/abc/def/ghi/tes.txt', 'c:/abc/def')).toBe('ghi/tes.txt');
  });

  it('leaves POSIX paths that differ only by case untouched', () => {
    expect(relativeToWorkspace('/home/user/Project/file.ts', '/home/user/project')).toBe('/home/user/Project/file.ts');
  });

  it('leaves paths outside the workspace untouched', () => {
    expect(relativeToWorkspace('c:/abc/other/file.ts', 'c:/abc/def')).toBe('c:/abc/other/file.ts');
  });
});
