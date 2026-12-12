import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { truncateHead, truncateTail } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import { readNumberedText, renderTruncatedText, shareOutputLimits } from '@pi-code/extension/utilities/truncate';

const limits = { maxLines: 5, maxBytes: 1024 };

function buildLines(count: number, prefix = 'line'): string {
  return Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`).join('\n');
}

describe('shareOutputLimits', () => {
  it('keeps the full budget for a single result', () => {
    expect(shareOutputLimits(limits, 1)).toBe(limits);
  });

  it('splits the budget across a batch', () => {
    expect(shareOutputLimits({ maxLines: 2000, maxBytes: 51200 }, 4)).toEqual({ maxLines: 500, maxBytes: 12800 });
  });

  it('never drops below one line or one kilobyte', () => {
    expect(shareOutputLimits({ maxLines: 2, maxBytes: 2048 }, 100)).toEqual({ maxLines: 1, maxBytes: 1024 });
  });
});

describe('truncateHead/truncateTail', () => {
  it('returns content untouched when it fits the budget', () => {
    const content = buildLines(3);
    const truncation = truncateHead(content, limits);

    expect(truncation.truncated).toBe(false);
    expect(renderTruncatedText(truncation, 'head')).toBe(content);
  });

  it('keeps the first lines and appends a notice when truncating the head', () => {
    const truncation = truncateHead(buildLines(10), limits);
    const text = renderTruncatedText(truncation, 'head');

    expect(truncation.truncated).toBe(true);
    expect(truncation.truncatedBy).toBe('lines');
    expect(text).toContain('line1');
    expect(text).toContain('line5');
    expect(text).not.toContain('line6');
    expect(text).toContain('Truncated: showing the first 5 of 10 lines (5 line output limit).');
  });

  it('keeps the last lines and appends a notice when truncating the tail', () => {
    const truncation = truncateTail(buildLines(10), limits);
    const text = renderTruncatedText(truncation, 'tail');

    expect(text).toContain('line10');
    expect(text).not.toContain('line5\n');
    expect(text).toContain('Truncated: showing the last 5 of 10 lines (5 line output limit).');
  });

  it('reports the byte limit when size is the binding constraint', () => {
    const content = buildLines(4, 'x'.repeat(200));
    const truncation = truncateHead(content, { maxLines: 100, maxBytes: 512 });

    expect(truncation.truncatedBy).toBe('bytes');
    expect(renderTruncatedText(truncation, 'head')).toMatch(/Truncated: showing the first \d+ of 4 lines \(.+ output limit\)\./);
  });

  it('appends the actionable hint to the notice', () => {
    const truncation = truncateHead(buildLines(10), limits);
    const text = renderTruncatedText(truncation, 'head', 'Use `ranges` to continue.');

    expect(text).toContain('(5 line output limit).');
    expect(text).toContain('Use `ranges` to continue.');
  });

  it('derives the hint from the retained content', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pi-code-truncate-'));
    const filePath = join(dir, 'numbered.txt');
    await writeFile(filePath, Array.from({ length: 10 }, (_, i) => `content${i + 1}`).join('\n'));

    try {
      // The range pulls in all ten lines so the 5-line output budget truncates.
      const text = await readNumberedText(filePath, limits, {
        ranges: [{ start: 1, end: 10 }],
        hint: (truncation) => `Retained ${truncation.outputLines} lines.`,
      });

      expect(text).toContain('(5 line output limit).');
      expect(text).toContain('Retained 5 lines.');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('emits only the notice when the first line alone busts the byte budget', () => {
    const truncation = truncateHead(`${'x'.repeat(500)}\nsecond`, { maxLines: 10, maxBytes: 100 });

    expect(truncation.firstLineExceedsLimit).toBe(true);
    expect(renderTruncatedText(truncation, 'head')).toBe(
      'Truncated: the first line on its own exceeds the 100B output limit, so no content could be shown.',
    );
  });
});
