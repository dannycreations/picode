import { MODEL_THINKING_LEVELS } from '@earendil-works/pi-ai/providers/model-schema';
import { getAgentDir, SettingsManager } from '@earendil-works/pi-coding-agent';
import { ConfigurationTarget, workspace } from 'vscode';

import { isProjectTrusted } from '@pi-code/extension/utilities/vscode';
import { DEFAULT_APP_ID } from '@pi-code/shared/core/constants';
import { parseLogLevel } from '@pi-code/shared/core/logger';
import { parseModelSelection } from '@pi-code/shared/core/protocol';
import { defaultSettingValue, getSettingSpec, SETTING_KEYS } from '@pi-code/shared/core/settings';
import { BYTES_PER_KILOBYTE } from '@pi-code/shared/utilities/common';

import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { WorkspaceConfiguration } from 'vscode';
import type { OutputLimits } from '@pi-code/extension/utilities/truncate';
import type { LevelSetting } from '@pi-code/shared/core/logger';
import type { ModelSelection } from '@pi-code/shared/core/protocol';
import type { AppSettings, SettingKey } from '@pi-code/shared/core/settings';
import type { ModelThinkingLevel } from '@pi-code/shared/core/types';

// VS Code settings are read from the editor on demand and only change in
// response to `onDidChangeConfiguration`, so the snapshot is memoized and invalidated
// from that single listener instead of being re-read on every tool call, turn, and tool result.
let cachedSettings: AppSettings | null = null;

export function invalidateAppSettings(): void {
  cachedSettings = null;
}

function coerceSetting<K extends SettingKey>(key: K, value: unknown): AppSettings[K] {
  const spec = getSettingSpec(key);

  switch (spec.type) {
    case 'boolean': {
      return (typeof value === 'boolean' ? value : defaultSettingValue(key)) as AppSettings[K];
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return defaultSettingValue(key);
      }
      return Math.min(Math.max(value, spec.minimum), spec.maximum) as AppSettings[K];
    }
    case 'string': {
      return (typeof value === 'string' ? value : defaultSettingValue(key)) as AppSettings[K];
    }
    case 'string[]': {
      if (Array.isArray(value)) {
        return value.filter((item) => typeof item === 'string') as unknown as AppSettings[K];
      }
      return defaultSettingValue(key);
    }
  }
}

function coerceSettings(values: Partial<Record<string, unknown>>): Partial<AppSettings> {
  const result: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    if (key in values) {
      result[key] = coerceSetting(key, values[key]);
    }
  }
  return result as Partial<AppSettings>;
}

export function readAppSettings(): AppSettings {
  if (cachedSettings) return cachedSettings;

  const config = workspace.getConfiguration(DEFAULT_APP_ID);
  const raw: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    raw[key] = config.get(key);
  }
  cachedSettings = coerceSettings(raw) as AppSettings;
  return cachedSettings;
}

export function readEnvLevel(): LevelSetting | undefined {
  return parseLogLevel(process.env['PI_CODE_LOG_LEVEL']);
}

export function readOutputLimits(): OutputLimits {
  const settings = readAppSettings();
  return { maxLines: settings.maxToolOutputLines, maxBytes: settings.maxToolOutputSizeKb * BYTES_PER_KILOBYTE };
}

export function applySessionOverrides(session: AgentSession): void {
  const settings = readAppSettings();
  const enabled = settings.retryOnError !== 0;
  const retrySpec = getSettingSpec('retryOnError');
  const isUnlimited = retrySpec.type === 'number' && settings.retryOnError === retrySpec.maximum;
  const maxRetries = isUnlimited ? Number.MAX_SAFE_INTEGER : settings.retryOnError;
  session.settingsManager.applyOverrides({ compaction: { enabled: false }, retry: { enabled, maxRetries } });
}

export function readModelSelection(key: 'commitMessageModel' | 'delegationTaskModel'): ModelSelection | undefined {
  return parseModelSelection(readAppSettings()[key]);
}

function isThinkingLevel(value: string): value is ModelThinkingLevel {
  return (MODEL_THINKING_LEVELS as readonly string[]).includes(value);
}

export function readThinkingLevel(key: 'commitMessageThinkingLevel' | 'delegationTaskThinkingLevel'): ModelThinkingLevel | undefined {
  const value = readAppSettings()[key];
  return isThinkingLevel(value) ? value : undefined;
}

function resolveConfigurationTarget(config: WorkspaceConfiguration, key: string): ConfigurationTarget {
  const inspected = config.inspect(key);
  if (inspected?.workspaceFolderValue !== undefined) return ConfigurationTarget.WorkspaceFolder;
  if (inspected?.workspaceValue !== undefined) return ConfigurationTarget.Workspace;
  return ConfigurationTarget.Global;
}

export async function writeAppSettings(partial: Partial<AppSettings>): Promise<void> {
  const config = workspace.getConfiguration(DEFAULT_APP_ID);
  for (const [key, value] of Object.entries(coerceSettings(partial))) {
    await config.update(key, value, resolveConfigurationTarget(config, key));
  }
}

const settingsManagers = new Map<string, SettingsManager>();

export function getSettingsManager(cwd: string): SettingsManager {
  let manager = settingsManagers.get(cwd);
  if (!manager) {
    manager = SettingsManager.create(cwd, getAgentDir(), { projectTrusted: isProjectTrusted(cwd) });
    settingsManagers.set(cwd, manager);
  } else {
    // Trust can change while the cached manager lives; refresh the snapshot
    // instead of trusting the value captured at creation.
    manager.setProjectTrusted(isProjectTrusted(cwd));
  }
  return manager;
}

export async function getDefaultModelSelection(cwd: string): Promise<Partial<ModelSelection>> {
  const manager = getSettingsManager(cwd);
  await manager.reload();

  const id = manager.getDefaultModel();
  const provider = manager.getDefaultProvider();
  return { id, provider };
}
