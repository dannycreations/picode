import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { argv, exit } from 'node:process';

import { getSettingSpec, SETTING_KEYS } from '@pi-code/shared/core/settings';

import type { SettingKey } from '@pi-code/shared/core/settings';

const packageDir = resolve(import.meta.dirname, '..');
const manifestPath = join(packageDir, 'package.json');

interface ConfigurationProperty {
  readonly type: 'boolean' | 'number' | 'string' | 'array';
  readonly items?: { readonly type: 'string' };
  readonly default: unknown;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly description?: string;
}

interface ManifestSettings {
  readonly properties: Record<string, ConfigurationProperty>;
  readonly restricted: readonly string[];
}

function buildProperty(key: SettingKey): ConfigurationProperty {
  const spec = getSettingSpec(key);

  switch (spec.type) {
    case 'boolean':
      return { type: 'boolean', default: spec.default, description: spec.description };
    case 'number':
      return { type: 'number', default: spec.default, minimum: spec.minimum, maximum: spec.maximum, description: spec.description };
    case 'string':
      return { type: 'string', default: spec.default, description: spec.description };
    case 'string[]':
      return { type: 'array', items: { type: 'string' }, default: [...spec.default], description: spec.description };
  }
}

export function buildManifestSettings(prefix: string): ManifestSettings {
  const properties: Record<string, ConfigurationProperty> = {};
  const restricted: string[] = [];

  for (const key of SETTING_KEYS) {
    const id = `${prefix}.${key}`;
    properties[id] = buildProperty(key);
    if (getSettingSpec(key).restricted) restricted.push(id);
  }

  return { properties, restricted };
}

interface Manifest {
  name: string;
  capabilities: { untrustedWorkspaces: { restrictedConfigurations: unknown } };
  contributes: { configuration: { properties: unknown } };
}

function readManifest(): { raw: string; manifest: Manifest } {
  const raw = readFileSync(manifestPath, 'utf8');
  return { raw, manifest: JSON.parse(raw) as Manifest };
}

async function format(source: string): Promise<string> {
  try {
    const prettier = await import('prettier');
    const options = await prettier.resolveConfig(manifestPath);
    return await prettier.format(source, { ...options, filepath: manifestPath });
  } catch {
    return source;
  }
}

async function main(checkOnly: boolean): Promise<void> {
  const { raw, manifest } = readManifest();
  const expected = buildManifestSettings(manifest.name);
  manifest.capabilities.untrustedWorkspaces.restrictedConfigurations = expected.restricted;
  manifest.contributes.configuration.properties = expected.properties;

  const next = await format(`${JSON.stringify(manifest, null, 2)}\n`);
  if (next === raw) {
    console.log('Manifest settings already up to date.');
    return;
  }

  if (checkOnly) {
    console.error('Manifest settings in package.json are out of date. Run `tsx scripts/settings.ts` to regenerate them.');
    exit(1);
  }

  writeFileSync(manifestPath, next);
  console.log(`Updated ${SETTING_KEYS.length} settings in package.json.`);
}

if (resolve(argv[1] ?? '') === resolve(import.meta.filename)) {
  main(argv.includes('--check')).catch((err) => {
    console.error(err);
    exit(1);
  });
}
