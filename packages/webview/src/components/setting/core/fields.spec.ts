import { describe, expect, it } from 'vitest';

import { getSettingSpec, SETTING_KEYS } from '@pi-code/shared/core/settings';
import {
  getChildFieldKeys,
  getRootFieldKeys,
  getVisibleFieldKeys,
  matchesQuery,
  SETTING_FIELDS,
  SETTINGS_TABS,
} from '@pi-code/webview/components/setting/core/fields';

describe('setting fields', () => {
  it('renders every schema key exactly once', () => {
    const rendered = SETTINGS_TABS.flatMap((tab) => getRootFieldKeys(tab.id)).flatMap((key) => [key, ...getChildFieldKeys(key)]);
    expect([...rendered].sort()).toEqual([...SETTING_KEYS].sort());
    expect(new Set(rendered).size).toBe(rendered.length);
  });

  it('nests controls under a parent setting from the same tab', () => {
    for (const key of SETTING_KEYS) {
      const { parent, tab } = SETTING_FIELDS[key];
      if (!parent) continue;
      expect(SETTING_FIELDS[parent].parent, key).toBeUndefined();
      expect(SETTING_FIELDS[parent].tab, key).toBe(tab);
    }
  });

  it('gives a model setting one thinking level to render beside it', () => {
    for (const key of SETTING_KEYS) {
      const parent = SETTING_FIELDS[key].parent;
      if (!parent) continue;

      if (getSettingSpec(parent).type === 'string') {
        expect(getChildFieldKeys(parent), key).toEqual([key]);
      } else {
        expect(['boolean', 'number'], parent).toContain(getSettingSpec(parent).type);
      }
    }
  });

  it('gives every list setting a placeholder', () => {
    for (const key of SETTING_KEYS) {
      if (getSettingSpec(key).type !== 'string[]') continue;
      const field = SETTING_FIELDS[key];
      expect('placeholder' in field && field.placeholder, key).toBeTruthy();
    }
  });

  describe('search query matching', () => {
    it('matches empty query correctly', () => {
      expect(matchesQuery('enableTodoTool', '')).toBe(true);
      expect(getVisibleFieldKeys('').has('enableTodoTool')).toBe(true);
    });

    it('matches by key name, label, or description', () => {
      // Key name match
      expect(matchesQuery('enableTodoTool', 'todotool')).toBe(true);
      // Label match
      expect(matchesQuery('enableTodoTool', 'Task Planning')).toBe(true);
      // Description match
      expect(matchesQuery('enableTodoTool', 'checklist')).toBe(true);
      // Non-match
      expect(matchesQuery('enableTodoTool', 'somethingelse')).toBe(false);
    });

    it('handles parent-child visibility nesting correctly', () => {
      // autoApproveRead is parent of autoApproveSkillReads, allowedReadPaths, deniedReadPaths
      // Searching for "Allowed Read Paths" should show child, and make parent visible too
      const childMatch = getVisibleFieldKeys('Allowed Read Paths');
      expect(childMatch.has('allowedReadPaths')).toBe(true);
      expect(childMatch.has('autoApproveRead')).toBe(true);

      // If parent matched, children are visible
      expect(getVisibleFieldKeys('Read Files').has('autoApproveSkillReads')).toBe(true);
    });
  });
});
