import { describe, expect, it } from 'vitest';

import { formatFileTree } from '@pi-code/shared/utilities/tree';

describe('formatFileTree', () => {
  it('renders a compact indented tree without repeating parent path segments', () => {
    const paths = ['src/', 'src/a.ts', 'src/sub/', 'src/sub/b.ts', 'readme.md'];
    const out = formatFileTree(paths, 'root');

    expect(out).toBe(['root', '├─ src/', '│  ├─ sub/', '│  │  └─ b.ts', '│  └─ a.ts', '└─ readme.md'].join('\n'));
  });

  it('treats trailing-slash entries as directories', () => {
    const out = formatFileTree(['dist/', 'dist/app.js'], 'root');

    expect(out).toBe(['root', '└─ dist/', '   └─ app.js'].join('\n'));
  });

  it('correctly identifies intermediate folders as directories even if not explicitly listed with a trailing slash', () => {
    const paths = ['src/a.ts', 'src/sub/b.ts', 'readme.md'];
    const out = formatFileTree(paths, 'root');

    expect(out).toBe(['root', '├─ src/', '│  ├─ sub/', '│  │  └─ b.ts', '│  └─ a.ts', '└─ readme.md'].join('\n'));
  });

  it('renders a folder with a single nested file', () => {
    const out = formatFileTree(['src/', 'src/a.ts'], 'root');

    expect(out).toBe(['root', '└─ src/', '   └─ a.ts'].join('\n'));
  });
});
