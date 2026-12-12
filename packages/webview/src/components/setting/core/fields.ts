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
const ROOT_KEYS_BY_TAB = new Map<SettingsTabId, SettingKey[]>();
const CHILD_KEYS_BY_PARENT = new Map<SettingKey, SettingKey[]>();

// The registry is static, so the tab/child groupings are built once instead
// of filtering the whole registry on every call.
for (const key of FIELD_KEYS) {
  const field = SETTING_FIELDS[key];
  if (field.parent) {
    const siblings = CHILD_KEYS_BY_PARENT.get(field.parent) ?? [];
    siblings.push(key);
    CHILD_KEYS_BY_PARENT.set(field.parent, siblings);
  } else {
    const roots = ROOT_KEYS_BY_TAB.get(field.tab) ?? [];
    roots.push(key);
    ROOT_KEYS_BY_TAB.set(field.tab, roots);
  }
}

export function getRootFieldKeys(tab: SettingsTabId): readonly SettingKey[] {
  return ROOT_KEYS_BY_TAB.get(tab) ?? [];
}

export function getChildFieldKeys(parent: SettingKey): readonly SettingKey[] {
  return CHILD_KEYS_BY_PARENT.get(parent) ?? [];
}

export function matchesQuery(key: SettingKey, query: string): boolean {
  const q = query.trim();
  if (!q) return true;

  const field = SETTING_FIELDS[key];
  const spec = getSettingSpec(key);

  return containsIgnoreCase(key, q) || containsIgnoreCase(field.label, q) || containsIgnoreCase(spec.description, q);
}

// Every field a search should show: the matches themselves, their ancestors
// (so a match has its parent header), and their descendants (so a parent
// match shows its whole subtree). Computed once per query; the recursive
// per-node visibility walk it replaces rescanned the tree on every render.
export function getVisibleFieldKeys(query: string): ReadonlySet<SettingKey> {
  if (!query.trim()) return new Set(FIELD_KEYS);

  const visible = new Set<SettingKey>(FIELD_KEYS.filter((key) => matchesQuery(key, query)));
  for (const key of [...visible]) {
    let parent = SETTING_FIELDS[key].parent;
    while (parent) {
      visible.add(parent);
      parent = SETTING_FIELDS[parent].parent;
    }

    const stack = [...getChildFieldKeys(key)];
    while (stack.length > 0) {
      const child = stack.pop();
      if (child === undefined || visible.has(child)) continue;
      visible.add(child);
      stack.push(...getChildFieldKeys(child));
    }
  }
  return visible;
}
