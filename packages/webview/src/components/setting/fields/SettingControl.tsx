import { findModel, formatModelSelection, parseModelSelection } from '@pi-code/shared/core/protocol';
import { getSettingSpec } from '@pi-code/shared/core/settings';
import { getChildFieldKeys, SETTING_FIELDS } from '@pi-code/webview/components/setting/core/fields';
import { SettingList } from '@pi-code/webview/components/setting/fields/SettingList';
import { buildSelectOptions, SettingModelSelect } from '@pi-code/webview/components/setting/fields/SettingModelSelect';
import { Accordion } from '@pi-code/webview/components/shared/Accordion';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { FC, ReactNode } from 'react';
import type { AppSettings, SettingKey } from '@pi-code/shared/core/settings';
import type { SettingChangeHandler } from '@pi-code/webview/components/setting/core/types';

interface SettingControlProps {
  readonly settingKey: SettingKey;
  readonly draftSettings: AppSettings;
  readonly onChange: SettingChangeHandler;
  readonly visibleKeys: ReadonlySet<SettingKey>;
}

const CHILDREN_CLASS = 'mt-1 pl-3 border-l-2 border-vscode-button-background/60 flex flex-col gap-4';

export const SettingControl: FC<SettingControlProps> = ({ settingKey, draftSettings, onChange, visibleKeys }) => {
  const spec = getSettingSpec(settingKey);
  const field = SETTING_FIELDS[settingKey];
  const value = draftSettings[settingKey];
  const models = useChatStore((state) => state.models);
  const chatModel = useChatStore((state) => state.selectedModel);

  const allChildKeys = getChildFieldKeys(settingKey);
  // Only the boolean and number controls render their children, so the tree is
  // built where it is shown instead of for every setting.
  const renderChildren = (): ReactNode => {
    const childKeys = allChildKeys.filter((childKey) => visibleKeys.has(childKey));
    if (childKeys.length === 0) return undefined;

    return childKeys.map((childKey) => (
      <SettingControl key={childKey} settingKey={childKey} draftSettings={draftSettings} onChange={onChange} visibleKeys={visibleKeys} />
    ));
  };

  switch (spec.type) {
    case 'boolean': {
      const checked = value === true;
      const children = renderChildren();
      return (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onChange(settingKey, e.target.checked)}
                className="cursor-pointer w-4 h-4 shrink-0 mt-0.5"
              />
              <div className="flex items-center gap-1.5 font-semibold text-xs text-vscode-foreground">
                <span>{field.label}</span>
              </div>
            </label>
            <span className="text-muted leading-normal">{spec.description}</span>
          </div>
          {children && (
            <Accordion open={checked}>
              <div className={CHILDREN_CLASS}>{children}</div>
            </Accordion>
          )}
        </div>
      );
    }

    case 'number': {
      const resolvedValue = typeof value === 'number' ? value : spec.default;
      const showUnlimited = settingKey === 'retryOnError' && resolvedValue === spec.maximum;
      const slider = 'slider' in field ? field.slider : undefined;
      const scale = slider?.scale ?? 1;
      const displayMin = spec.minimum / scale;
      const displayMax = spec.maximum / scale;
      const displayValue = resolvedValue / scale;
      const percentage = ((displayValue - displayMin) / (displayMax - displayMin)) * 100;
      const trackStyle = {
        background: `linear-gradient(to right, var(--vscode-button-background) ${percentage}%, var(--vscode-input-background) ${percentage}%)`,
      };
      const children = renderChildren();

      return (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-vscode-foreground">
            <span>{field.label}</span>
          </div>
          <div className="flex items-center gap-4">
            <input
              type="range"
              min={displayMin}
              max={displayMax}
              step={(slider?.step ?? 1) / scale}
              value={displayValue}
              style={trackStyle}
              onChange={(e) => onChange(settingKey, parseInt(e.target.value, 10) * scale)}
              className="w-full appearance-none h-2 rounded-sm border border-vscode-settings-checkboxBorder outline-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-vscode-button-background [&::-webkit-slider-thumb]:border-none [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-vscode-button-background [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:cursor-pointer"
            />
            <span className="w-14 text-sm text-vscode-foreground text-right">
              {showUnlimited ? '∞' : displayValue}
              {slider?.unit ?? ''}
            </span>
          </div>
          <div className="text-muted leading-normal">{spec.description}</div>
          {children && <div className={CHILDREN_CLASS}>{children}</div>}
        </div>
      );
    }

    case 'string': {
      // Empty value means "follow the chat selection"; keep an unknown stored
      // model visible instead of silently showing the default option.
      const selected = typeof value === 'string' ? value : '';
      const options = buildSelectOptions(
        models.map((model) => ({ value: formatModelSelection(model), label: model.name })),
        selected,
      );

      // A model setting owns one string child: the thinking level, rendered at
      // the right of the model dropdown the way the footer pairs them.
      const thinkingKey = allChildKeys.find((key) => getSettingSpec(key).type === 'string');
      const thinkingValue = thinkingKey ? draftSettings[thinkingKey] : '';
      const selectedModel = findModel(models, parseModelSelection(selected) ?? chatModel);

      return (
        <SettingModelSelect
          label={field.label}
          description={spec.description}
          value={selected}
          options={options}
          onChange={(next) => onChange(settingKey, next)}
          thinkingLevel={typeof thinkingValue === 'string' ? thinkingValue : ''}
          thinkingLevels={selectedModel?.thinkingLevels ?? []}
          onChangeThinkingLevel={thinkingKey ? (next) => onChange(thinkingKey, next) : undefined}
        />
      );
    }

    case 'string[]':
      return (
        <SettingList
          label={field.label}
          description={spec.description}
          placeholder={'placeholder' in field ? field.placeholder : ''}
          inputs={Array.isArray(value) ? value : []}
          onChange={(next) => onChange(settingKey, next)}
        />
      );
  }
};
