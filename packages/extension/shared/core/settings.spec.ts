import { describe, expect, it } from 'vitest';

import { coerceSettings, defaultSettings, getSettingSpec, SETTING_KEYS } from '@pi-code/shared/core/settings';

const DEFAULT_SETTINGS = defaultSettings();

describe('settings schema', () => {
  it('derives keys and defaults from the schema', () => {
    for (const key of SETTING_KEYS) {
      expect(DEFAULT_SETTINGS[key], key).toEqual(getSettingSpec(key).default);
    }
  });

  it('hands out fresh array defaults', () => {
    const first = defaultSettings();
    const second = defaultSettings();
    expect(first.allowedReadPaths).not.toBe(second.allowedReadPaths);
    expect(first.allowedReadPaths).toEqual([]);
  });
});

describe('coerceSetting', () => {
  // One setting at a time through the public coercion entry.
  const coerce = (values: Record<string, unknown>) => coerceSettings(values);

  it('falls back to the default on a type mismatch', () => {
    expect(coerce({ autoApproveRead: 'yes' }).autoApproveRead).toBe(false);
    expect(coerce({ maxWorkspaceFiles: '100' }).maxWorkspaceFiles).toBe(DEFAULT_SETTINGS.maxWorkspaceFiles);
    expect(coerce({ maxWorkspaceFiles: Number.NaN }).maxWorkspaceFiles).toBe(DEFAULT_SETTINGS.maxWorkspaceFiles);
    expect(coerce({ commitMessageModel: 42 }).commitMessageModel).toBe('');
    expect(coerce({ allowedReadPaths: 'src/**' }).allowedReadPaths).toEqual([]);
  });

  it('clamps numbers into the declared bounds', () => {
    expect(coerce({ autoCompactContextPercent: 999 }).autoCompactContextPercent).toBe(100);
    expect(coerce({ autoCompactContextPercent: -1 }).autoCompactContextPercent).toBe(10);
    expect(coerce({ autoCompactContextPercent: 55 }).autoCompactContextPercent).toBe(55);
  });

  it('keeps only string entries in list settings', () => {
    expect(coerce({ allowedExecuteCommands: ['npm', 7, null, 'git'] }).allowedExecuteCommands).toEqual(['npm', 'git']);
  });
});

describe('coerceSettings', () => {
  it('drops unknown keys and normalizes the rest', () => {
    expect(coerceSettings({ autoApproveWrite: true, maxGitStatusFiles: 9001, nope: 'gone' })).toEqual({
      autoApproveWrite: true,
      maxGitStatusFiles: 50,
    });
  });
});
