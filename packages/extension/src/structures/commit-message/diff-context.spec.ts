import { describe, expect, it } from 'vitest';

import { buildGitContext, formatChangedFiles, resolveDiffCharBudget } from '@pi-code/extension/structures/commit-message/diff-context';

const files = [
  { relativePath: 'src/a.ts', isUntracked: false },
  { relativePath: 'src/b.ts', isUntracked: true },
];

function buildDiff(fileCount: number, lineSize: number): string {
  return Array.from({ length: fileCount }, (_, file) => [`diff --git a/file${file}.ts b/file${file}.ts`, `+${'x'.repeat(lineSize)}`].join('\n')).join(
    '\n',
  );
}

describe('resolveDiffCharBudget', () => {
  it('grows with the model context window', () => {
    const small = resolveDiffCharBudget(16_000, 800, 2048);
    const large = resolveDiffCharBudget(200_000, 800, 2048);

    expect(large).toBeGreaterThan(small);
  });

  it('shrinks when the base prompt or output reserve grows', () => {
    const base = resolveDiffCharBudget(32_000, 500, 1024);

    expect(resolveDiffCharBudget(32_000, 5_000, 1024)).toBeLessThan(base);
    expect(resolveDiffCharBudget(32_000, 500, 4096)).toBeLessThan(base);
  });

  it('keeps a usable floor for tiny context windows', () => {
    expect(resolveDiffCharBudget(1_000, 5_000, 10_000)).toBeGreaterThan(0);
  });
});

describe('formatChangedFiles', () => {
  it('lists every file with its status', () => {
    expect(formatChangedFiles(files, true)).toBe('## Changed Files\n\n- src/a.ts (staged)\n- src/b.ts (untracked)');
    expect(formatChangedFiles(files, false)).toContain('- src/a.ts (modified)');
  });
});

describe('buildGitContext', () => {
  it('keeps the whole diff when it fits the budget', () => {
    const diff = buildDiff(3, 20);
    const context = buildGitContext(diff, files, false, 10_000);

    expect(context).toContain('## Git Context');
    expect(context).toContain('```diff');
    expect(context).toContain(diff);
    expect(context).not.toContain('diff truncated');
  });

  it('keeps every changed file and both ends of an oversized diff', () => {
    const diff = buildDiff(200, 200);
    const context = buildGitContext(diff, files, false, 4_000);

    expect(context).toContain('src/a.ts');
    expect(context).toContain('src/b.ts');
    expect(context).toContain('diff --git a/file0.ts');
    expect(context).toContain('diff --git a/file199.ts');
    expect(context).toContain('diff truncated');
    expect(context.length).toBeLessThan(4_200);
  });
});
