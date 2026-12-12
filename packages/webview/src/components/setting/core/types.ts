import type { LucideIcon } from 'lucide-react';
import type { AppSettings, SettingKey, SettingSpecOf } from '@pi-code/shared/core/settings';

export type SettingsTabId = 'ability' | 'approval' | 'behaviour' | 'context';

export interface SettingsTab {
  readonly id: SettingsTabId;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly description: string;
}

interface SettingFieldBase {
  readonly tab: SettingsTabId;
  readonly label: string;
  readonly parent?: SettingKey;
}

interface SettingListField extends SettingFieldBase {
  readonly placeholder: string;
}

interface SliderMeta {
  readonly step?: number;
  readonly unit?: string;
  readonly scale?: number;
}

interface NumberField extends SettingFieldBase {
  readonly slider?: SliderMeta;
}

type SettingField<K extends SettingKey> = SettingSpecOf<K>['type'] extends 'string[]'
  ? SettingListField
  : SettingSpecOf<K>['type'] extends 'number'
    ? NumberField
    : SettingFieldBase;

export type SettingFieldRegistry = {
  readonly [K in SettingKey]: SettingField<K>;
};

export type SettingChangeHandler = (key: SettingKey, value: AppSettings[SettingKey]) => void;
