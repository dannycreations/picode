import { describe, expect, it } from 'vitest';

import { defaultSettingValue, getSettingSpec, SETTING_KEYS } from '@pi-code/shared/core/settings';

describe('settings schema', () => {
  it('derives keys and defaults from the schema', () => {
    for (const key of SETTING_KEYS) {
      expect(defaultSettingValue(key), key).toEqual(getSettingSpec(key).default);
    }
  });

  it('hands out fresh array defaults', () => {
    expect(defaultSettingValue('allowedReadPaths')).not.toBe(defaultSettingValue('allowedReadPaths'));
    expect(defaultSettingValue('allowedReadPaths')).toEqual([]);
  });
});
