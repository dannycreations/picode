import { describe, expect, it } from 'vitest';

import { formatDuration, relativeToWorkspace, resolveThinkingLevel } from '@pi-code/webview/utilities/common';

describe('formatDuration', () => {
  it('formats elapsed time as mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(5)).toBe('00:05');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(599)).toBe('09:59');
    expect(formatDuration(-3)).toBe('00:00');
  });
});

describe('resolveThinkingLevel', () => {
  const levels = ['off', 'low', 'medium'] as const;

  it('keeps the preferred level while the model supports it', () => {
    expect(resolveThinkingLevel(levels, 'low')).toBe('low');
  });

  it('falls back when the preferred level is unsupported or absent', () => {
    expect(resolveThinkingLevel(levels, 'high')).toBe('medium');
    expect(resolveThinkingLevel(levels, null)).toBe('medium');
  });

  it('falls back to the first level when only "off" exists', () => {
    expect(resolveThinkingLevel(['off'] as const, null)).toBe('off');
  });

  it('returns null for a model without thinking levels', () => {
    expect(resolveThinkingLevel([], null)).toBeNull();
  });
});

describe('relativeToWorkspace', () => {
  it('returns the path unchanged when no workspace root is known', () => {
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
