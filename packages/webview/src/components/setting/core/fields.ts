import { Cog, Database, ShieldCheck, Sparkles } from 'lucide-react';

import { getSettingSpec } from '@pi-code/shared/core/settings';
import { containsIgnoreCase } from '@pi-code/shared/utilities/common';

import type { SettingKey } from '@pi-code/shared/core/settings';
import type { SettingFieldRegistry, SettingsTab, SettingsTabId } from '@pi-code/webview/components/setting/core/types';

export const SETTINGS_TABS: readonly SettingsTab[] = [
  {
    id: 'ability',
    label: 'Ability',
    icon: Sparkles,
    description: 'Choose what the agent is able to do for you.',
  },
  {
    id: 'approval',
    label: 'Approval',
    icon: ShieldCheck,
    description: 'Choose which agent actions run without asking you first.',
  },
  {
    id: 'behaviour',
    label: 'Behaviour',
    icon: Cog,
    description: 'Adjust how the agent works.',
  },
  {
    id: 'context',
    label: 'Context',
    icon: Database,
    description: 'Choose how much the agent can see while it works.',
  },
];

export const SETTING_FIELDS: SettingFieldRegistry = {
  enableTodoTool: { tab: 'ability', label: 'Task Planning' },
  enableAskQuestionTool: { tab: 'ability', label: 'Clarifying Questions' },
  enableSubagentTool: { tab: 'ability', label: 'Task Delegation' },
  enableAgentRules: { tab: 'ability', label: 'Project Rules' },
  enableSkillDiscovery: { tab: 'ability', label: 'Skill Discovery' },
  enableMcpTool: { tab: 'ability', label: 'Model Context Protocol' },

  yolo: { tab: 'approval', label: 'YOLO Mode' },
  yoloRespectDenied: { tab: 'approval', label: 'Respect Denied Tools', parent: 'yolo' },

  autoApproveRead: { tab: 'approval', label: 'Read Files' },
  autoApproveSkillReads: { tab: 'approval', label: 'Skill Reading', parent: 'autoApproveRead' },
  allowedReadPaths: { tab: 'approval', label: 'Allowed Read Paths', parent: 'autoApproveRead', placeholder: 'e.g. src/**/*.ts' },
  deniedReadPaths: { tab: 'approval', label: 'Denied Read Paths', parent: 'autoApproveRead', placeholder: 'e.g. env/*.env' },

  autoApproveWrite: { tab: 'approval', label: 'Write & Edit Files' },
  allowedWritePaths: { tab: 'approval', label: 'Allowed Write Paths', parent: 'autoApproveWrite', placeholder: 'e.g. src/**/*.ts' },
  deniedWritePaths: { tab: 'approval', label: 'Denied Write Paths', parent: 'autoApproveWrite', placeholder: 'e.g. package.json' },

  autoApproveDelete: { tab: 'approval', label: 'Delete Files' },
  allowedDeletePaths: { tab: 'approval', label: 'Allowed Delete Paths', parent: 'autoApproveDelete', placeholder: 'e.g. temp/**/*.log' },
  deniedDeletePaths: { tab: 'approval', label: 'Denied Delete Paths', parent: 'autoApproveDelete', placeholder: 'e.g. src/**/*.ts' },

  autoApproveExecute: { tab: 'approval', label: 'Execute Commands' },
  allowedExecuteCommands: { tab: 'approval', label: 'Allowed Commands', parent: 'autoApproveExecute', placeholder: 'e.g. npm' },
  deniedExecuteCommands: { tab: 'approval', label: 'Denied Commands', parent: 'autoApproveExecute', placeholder: 'e.g. rm -rf' },

  commitMessageModel: { tab: 'behaviour', label: 'Commit message model' },
  commitMessageThinkingLevel: { tab: 'behaviour', label: 'Commit message thinking level', parent: 'commitMessageModel' },
  delegationTaskModel: { tab: 'behaviour', label: 'Delegation task model' },
  delegationTaskThinkingLevel: { tab: 'behaviour', label: 'Delegation task thinking level', parent: 'delegationTaskModel' },
  maxConcurrentFileReads: { tab: 'behaviour', label: 'Concurrent file reads limit' },
  maxCommandTimeoutMs: { tab: 'behaviour', label: 'Command timeout limit', slider: { step: 60_000, unit: 'min', scale: 60_000 } },
  retryOnError: { tab: 'behaviour', label: 'Retry on error' },
  minTextAttachment: { tab: 'behaviour', label: 'Text attachment threshold', slider: { step: 100 } },

  autoCompactContext: { tab: 'context', label: 'Automatic trigger compaction' },
  autoCompactContextPercent: { tab: 'context', label: 'Compaction threshold', parent: 'autoCompactContext', slider: { unit: '%' } },
  maxOpenTabsContext: { tab: 'context', label: 'Open tabs context limit' },
  maxWorkspaceFiles: { tab: 'context', label: 'Workspace files context limit' },
  excludeIgnoredFiles: { tab: 'context', label: 'Exclude ignored files', parent: 'maxWorkspaceFiles' },
  maxGitStatusFiles: { tab: 'context', label: 'Git status max files' },
  maxToolOutputLines: { tab: 'context', label: 'Tool output line limit', slider: { step: 100 } },
  maxToolOutputSizeKb: { tab: 'context', label: 'Tool output size limit', slider: { step: 5, unit: 'KB' } },
};

const FIELD_KEYS = Object.keys(SETTING_FIELDS) as readonly SettingKey[];

export function getRootFieldKeys(tab: SettingsTabId): readonly SettingKey[] {
  return FIELD_KEYS.filter((key) => SETTING_FIELDS[key].tab === tab && !SETTING_FIELDS[key].parent);
}

export function getChildFieldKeys(parent: SettingKey): readonly SettingKey[] {
  return FIELD_KEYS.filter((key) => SETTING_FIELDS[key].parent === parent);
}

export function matchesQuery(key: SettingKey, query: string): boolean {
  const q = query.trim();
  if (!q) return true;

  const field = SETTING_FIELDS[key];
  const spec = getSettingSpec(key);

  return containsIgnoreCase(key, q) || containsIgnoreCase(field.label, q) || containsIgnoreCase(spec.description, q);
}

export function isFieldVisible(key: SettingKey, query: string, parentMatched = false): boolean {
  if (!query.trim()) return true;

  const matched = parentMatched || matchesQuery(key, query);
  if (matched) return true;

  const childKeys = getChildFieldKeys(key);
  return childKeys.some((childKey) => isFieldVisible(childKey, query, matched));
}
