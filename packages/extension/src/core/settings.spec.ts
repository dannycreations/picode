import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  invalidateAppSettings,
  readAppSettings,
  readEnvLevel,
  readModelSelection,
  readOutputLimits,
  readThinkingLevel,
} from '@pi-code/extension/core/settings';
import { getSettingSpec, SETTING_KEYS } from '@pi-code/shared/core/settings';
import manifest from '../../package.json' with { type: 'json' };
import { buildManifestSettings } from '../../scripts/settings';

const { configValues } = vi.hoisted(() => ({ configValues: {} as Record<string, unknown> }));

vi.mock('vscode', () => ({
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  workspace: { getConfiguration: () => ({ get: (key: string) => configValues[key] }) },
}));

describe('readAppSettings coercion', () => {
  beforeEach(() => {
    for (const key of Object.keys(configValues)) delete configValues[key];
    invalidateAppSettings();
  });

  it('falls back to the default on a type mismatch', () => {
    Object.assign(configValues, { autoApproveRead: 'yes', maxWorkspaceFiles: '100', commitMessageModel: 42, allowedReadPaths: 'src/**' });
    const settings = readAppSettings();
    expect(settings.autoApproveRead).toBe(false);
    expect(settings.maxWorkspaceFiles).toBe(100);
    expect(settings.commitMessageModel).toBe('');
    expect(settings.allowedReadPaths).toEqual([]);
  });

  it('clamps numbers into the declared bounds', () => {
    Object.assign(configValues, { autoCompactContextPercent: 999 });
    expect(readAppSettings().autoCompactContextPercent).toBe(100);
  });

  it('keeps only string entries in list settings', () => {
    Object.assign(configValues, { allowedExecuteCommands: ['npm', 7, null, 'git'] });
    expect(readAppSettings().allowedExecuteCommands).toEqual(['npm', 'git']);
  });
});

describe('readEnvLevel', () => {
  afterEach(() => {
    delete process.env['PI_CODE_LOG_LEVEL'];
  });

  it('reads the log level from the environment', () => {
    process.env['PI_CODE_LOG_LEVEL'] = ' Debug ';
    expect(readEnvLevel()).toBe('debug');
  });

  it('returns undefined when the variable is unset or invalid', () => {
    expect(readEnvLevel()).toBeUndefined();
    process.env['PI_CODE_LOG_LEVEL'] = 'loud';
    expect(readEnvLevel()).toBeUndefined();
  });
});

describe('readOutputLimits', () => {
  beforeEach(() => {
    for (const key of Object.keys(configValues)) delete configValues[key];
    invalidateAppSettings();
  });

  it('converts the kilobyte setting into a byte budget', () => {
    Object.assign(configValues, { maxToolOutputLines: 1500, maxToolOutputSizeKb: 32 });
    expect(readOutputLimits()).toEqual({ maxLines: 1500, maxBytes: 32 * 1024 });
  });

  it('matches the pi defaults out of the box', () => {
    // An unset key falls back to the schema default declared in package.json.
    expect(readOutputLimits()).toEqual({ maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  });

  it('re-reads the budget after the settings cache is invalidated', () => {
    Object.assign(configValues, { maxToolOutputSizeKb: 8 });
    expect(readOutputLimits().maxBytes).toBe(8 * 1024);

    Object.assign(configValues, { maxToolOutputSizeKb: 16 });
    invalidateAppSettings();
    expect(readOutputLimits().maxBytes).toBe(16 * 1024);
  });
});

describe('model and thinking level settings', () => {
  beforeEach(() => {
    for (const key of Object.keys(configValues)) delete configValues[key];
    invalidateAppSettings();
  });

  it('splits a configured model into provider and id', () => {
    Object.assign(configValues, { delegationTaskModel: 'openrouter/anthropic/claude-sonnet-4' });

    expect(readModelSelection('delegationTaskModel')).toEqual({ provider: 'openrouter', id: 'anthropic/claude-sonnet-4' });
  });

  it('reports nothing for an unset or unusable value', () => {
    Object.assign(configValues, { delegationTaskModel: 'anthropic', commitMessageThinkingLevel: 'maximum' });

    expect(readModelSelection('delegationTaskModel')).toBeUndefined();
    expect(readThinkingLevel('commitMessageThinkingLevel')).toBeUndefined();
    expect(readModelSelection('commitMessageModel')).toBeUndefined();
    expect(readThinkingLevel('delegationTaskThinkingLevel')).toBeUndefined();
  });

  it('keeps a stored thinking level the agent understands', () => {
    Object.assign(configValues, { commitMessageThinkingLevel: 'high', delegationTaskThinkingLevel: 'off' });

    expect(readThinkingLevel('commitMessageThinkingLevel')).toBe('high');
    expect(readThinkingLevel('delegationTaskThinkingLevel')).toBe('off');
  });
});

describe('contributed configuration', () => {
  it('matches the shared settings schema', () => {
    const expected = buildManifestSettings(manifest.name);
    expect(manifest.contributes.configuration.properties).toEqual(expected.properties);
  });

  it('declares exactly the schema keys', () => {
    const declared = Object.keys(manifest.contributes.configuration.properties).map((key) => key.slice(manifest.name.length + 1));
    expect(declared).toEqual([...SETTING_KEYS]);
  });

  it('restricts every trust sensitive setting in untrusted workspaces', () => {
    const { restricted } = buildManifestSettings(manifest.name);
    expect(manifest.capabilities.untrustedWorkspaces.restrictedConfigurations).toEqual([...restricted]);
    expect(restricted.length).toBeGreaterThan(0);
  });
});

describe('schema defaults', () => {
  it('keeps every default inside its own bounds', () => {
    for (const key of SETTING_KEYS) {
      const spec = getSettingSpec(key);
      if (spec.type !== 'number') continue;
      expect(spec.default, key).toBeGreaterThanOrEqual(spec.minimum);
      expect(spec.default, key).toBeLessThanOrEqual(spec.maximum);
    }
  });
});
