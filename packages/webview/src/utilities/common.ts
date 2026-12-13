import { isWindowsAbsolutePath, normalizeSeparators } from '@pi-code/shared/utilities/common';

import type { ModelThinkingLevel } from '@pi-code/shared/core/types';

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      if (e.target?.result) {
        resolve(e.target.result as string);
      } else {
        reject(new Error('File reading resulted in empty payload.'));
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function resolveThinkingLevel(
  levels: readonly ModelThinkingLevel[],
  preferred: ModelThinkingLevel | null | undefined,
): ModelThinkingLevel | null {
  if (preferred && levels.includes(preferred)) return preferred;
  if (levels.length === 0) return null;
  if (levels.includes('medium')) return 'medium';
  return levels.find((level) => level !== 'off') ?? levels[0];
}

function startsWithFold(haystack: string, needle: string): boolean {
  return haystack.length >= needle.length && haystack.slice(0, needle.length).toLowerCase() === needle.toLowerCase();
}

export function relativeToWorkspace(path: string, root: string): string {
  const normPath = normalizeSeparators(path);
  const normRoot = normalizeSeparators(root).replace(/\/+$/, '');
  if (normRoot === '') return path;

  const caseInsensitive = isWindowsAbsolutePath(normRoot);
  const rootWithSlash = `${normRoot}/`;
  const inside = caseInsensitive ? startsWithFold(normPath, rootWithSlash) : normPath.startsWith(rootWithSlash);

  return inside ? normPath.slice(rootWithSlash.length) : path;
}
