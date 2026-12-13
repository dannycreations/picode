import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getDefaultModelSelection } from '@pi-code/extension/core/settings';
import { getInitData, refreshModelCatalog, streamHistory } from '@pi-code/extension/structures/agent-webview/session';
import { logger } from '@pi-code/shared/core/logger';

import type { Api, Model } from '@earendil-works/pi-ai';
import type { AgentSessionServices, ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { MockInstance } from 'vitest';

vi.mock('@pi-code/extension/core/settings', () => ({
  getDefaultModelSelection: vi.fn(async () => ({ id: 'zen-model', provider: 'zen' })),
  getSettingsManager: () => ({ getDefaultThinkingLevel: () => undefined }),
  readAppSettings: () => ({}),
  readEnvLevel: () => undefined,
}));

vi.mock('@pi-code/extension/structures/chat-command/invocation', () => ({
  collectCommands: () => [],
  injectResourceMessages: vi.fn(),
}));

const hoisted = vi.hoisted(() => ({ readDirectory: vi.fn(), stat: vi.fn() }));

vi.mock('vscode', () => ({
  FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
  Uri: { file: (path: string) => ({ fsPath: path }) },
  window: { showWarningMessage: vi.fn(), showSaveDialog: vi.fn(async () => undefined) },
  workspace: { fs: { readDirectory: hoisted.readDirectory, stat: hoisted.stat } },
}));

const model = (provider: string, id: string): Model<Api> =>
  ({ provider, id, name: `${provider} ${id}`, contextWindow: 200_000, input: ['text'] }) as unknown as Model<Api>;

// The snapshot stands in for the catalog the services restore from disk; the
// availability pass is the part the first list must not wait on.
function makeRuntime(cached: Model<Api>[], available: Model<Api>[], all: Model<Api>[] = [...cached, ...available]): ModelRuntime {
  return {
    getAvailableSnapshot: () => cached,
    getModels: () => all,
    getAvailable: vi.fn(async () => available),
  } as unknown as ModelRuntime;
}

const makeServices = (modelRuntime: ModelRuntime): AgentSessionServices => ({ modelRuntime, resourceLoader: {} }) as unknown as AgentSessionServices;

let warn: MockInstance<typeof logger.warn>;

beforeEach(() => {
  vi.clearAllMocks();
  // Every path in this file reports through the logger; capture the calls so
  // the run stays quiet and the tests can check what was reported.
  warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

describe('getInitData model list', () => {
  it('lists the restored snapshot without waiting on the availability pass', async () => {
    // An extension provider's models are in the cache but its auth check has
    // not settled yet, so a list built from getAvailable() would drop them.
    const zen = model('zen', 'space-bunny-free');
    const anthropic = model('anthropic', 'claude-opus-4-8');
    const runtime = makeRuntime([anthropic, zen], [anthropic]);

    const data = await getInitData('C:/workspace', makeServices(runtime));

    expect(runtime.getAvailable).not.toHaveBeenCalled();
    expect(data.models.map((entry) => `${entry.provider}/${entry.id}`)).toEqual(['anthropic/claude-opus-4-8', 'zen/space-bunny-free']);
    // The persisted "zen-model" is not in this catalog, so the first model of
    // the provider the user chose stands in, not the first model overall.
    expect(data.default_model).toMatchObject({ id: 'space-bunny-free', provider: 'zen' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"zen/zen-model" is not in the catalog'));
  });

  it('falls back to the full catalog when nothing is cached yet', async () => {
    const cached = model('openai', 'gpt-5');
    const runtime = makeRuntime([], [cached]);

    const data = await getInitData('C:/workspace', makeServices(runtime));

    expect(data.models.map((entry) => `${entry.provider}/${entry.id}`)).toEqual(['openai/gpt-5']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"zen/zen-model" is not in the catalog'));
  });

  it('names the selection it could not resolve and keeps its provider', async () => {
    // The catalog carries the provider but not the persisted model, so the
    // footer must stay on that provider and report the stale selection.
    const kilo = model('ext-kilo', 'cohere/north-mini-code:free');
    const anthropic = model('anthropic', 'claude-opus-4-8');
    const runtime = makeRuntime([kilo, anthropic], [kilo, anthropic]);
    vi.mocked(getDefaultModelSelection).mockResolvedValue({ id: 'stepfun/step-3.7-flash:free', provider: 'ext-kilo' });

    const data = await getInitData('C:/workspace', makeServices(runtime));

    expect(data.default_model).toMatchObject({ id: 'cohere/north-mini-code:free', provider: 'ext-kilo' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"ext-kilo/stepfun/step-3.7-flash:free" is not in the catalog'));
  });

  it('never resolves a model id to a provider the settings did not name', async () => {
    const shared = model('ext-kilo', 'shared-id');
    const zen = model('ext-zen', 'space-bunny-free');
    const runtime = makeRuntime([shared, zen], [shared, zen]);
    vi.mocked(getDefaultModelSelection).mockResolvedValue({ id: 'shared-id', provider: 'ext-zen' });

    const data = await getInitData('C:/workspace', makeServices(runtime));

    expect(data.default_model).toMatchObject({ id: 'space-bunny-free', provider: 'ext-zen' });
  });

  it('falls back to the first catalog entry when the persisted provider is unknown', async () => {
    const anthropic = model('anthropic', 'claude-opus-4-8');
    const runtime = makeRuntime([anthropic], [anthropic]);
    // "kilo" is not a provider id; the extension registers as "ext-kilo".
    vi.mocked(getDefaultModelSelection).mockResolvedValue({ id: 'stepfun/step-3.7-flash:free', provider: 'kilo' });

    const data = await getInitData('C:/workspace', makeServices(runtime));

    expect(data.default_model).toMatchObject({ id: 'claude-opus-4-8', provider: 'anthropic' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"kilo/stepfun/step-3.7-flash:free" is not in the catalog'));
  });
});

describe('refreshModelCatalog', () => {
  it('reports the provider whose catalog refresh failed', async () => {
    const runtime = {
      refresh: vi.fn(async () => ({
        aborted: false,
        errors: new Map([['ext-kilo', new Error('Kilo models request failed: 503')]]),
      })),
      getAvailable: vi.fn(async () => [model('ext-zen', 'big-pickle')]),
    } as unknown as ModelRuntime;

    const models = await refreshModelCatalog(runtime);

    expect(models?.map((entry) => `${entry.provider}/${entry.id}`)).toEqual(['ext-zen/big-pickle']);
    expect(warn).toHaveBeenCalledWith('Model catalog refresh failed for provider "ext-kilo": Kilo models request failed: 503');
  });
});

describe('streamHistory', () => {
  const WORKSPACE_COUNT = 30;

  let agentDir = '';
  let previousAgentDir: string | undefined;

  beforeEach(async () => {
    hoisted.readDirectory.mockImplementation(async (uri: { fsPath: string }) => {
      const dirents = await readdir(uri.fsPath, { withFileTypes: true });
      return dirents
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((dirent): [string, number] => [dirent.name, dirent.isDirectory() ? 2 : dirent.isFile() ? 1 : 64]);
    });
    // The file number stands in for mtime so newest-first ordering inside a
    // batch is deterministic regardless of filesystem timestamp resolution.
    hoisted.stat.mockImplementation(async (uri: { fsPath: string }) => {
      const match = /session-(\d+)\.jsonl$/.exec(uri.fsPath);
      return { mtime: 1_000_000 + Number(match?.[1] ?? 0) * 1000 };
    });

    previousAgentDir = process.env['PI_CODING_AGENT_DIR'];
    agentDir = await mkdtemp(join(tmpdir(), 'pi-code-history-'));
    process.env['PI_CODING_AGENT_DIR'] = agentDir;

    for (let index = 0; index < WORKSPACE_COUNT; index++) {
      const dir = join(agentDir, 'sessions', `--ws-${String(index).padStart(2, '0')}--`);
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, `session-${index}.jsonl`),
        [
          JSON.stringify({ type: 'session', id: `id-${index}`, timestamp: '2026-01-01T00:00:00.000Z' }),
          JSON.stringify({ type: 'message', message: { role: 'user', content: `task ${index}` } }),
          '',
        ].join('\n'),
      );
    }
  });

  afterEach(async () => {
    if (previousAgentDir === undefined) delete process.env['PI_CODING_AGENT_DIR'];
    else process.env['PI_CODING_AGENT_DIR'] = previousAgentDir;
    await rm(agentDir, { recursive: true, force: true });
  });

  it('yields the globally newest chunk first, then gradually older chunks', async () => {
    const history = streamHistory('C:/workspace', 'all');

    const first = await history.next();
    if (first.done) throw new Error('streamHistory yielded no chunk');
    const firstItems = first.value;
    expect(firstItems.length).toBeGreaterThan(0);
    // The newest session overall is in the last listing batch, so it leads
    // the first chunk instead of arriving only once the stream has drained.
    // Listing and stating every file up front is what makes that possible;
    // the expensive preview reads still stream in afterwards.
    expect(firstItems[0]?.id).toBe(`id-${WORKSPACE_COUNT - 1}`);
    const timestamps = firstItems.map((item) => item.timestamp);
    expect(timestamps).toEqual([...timestamps].sort((a, b) => b - a));

    const ids = firstItems.map((item) => item.id);
    for await (const chunk of history) {
      ids.push(...chunk.map((item) => item.id));
    }

    // The whole stream is one newest-to-oldest sequence across chunk and
    // listing-batch boundaries, so each new chunk only appends older items.
    expect(ids).toEqual(Array.from({ length: WORKSPACE_COUNT }, (_, index) => `id-${WORKSPACE_COUNT - 1 - index}`));
    // One root listing plus one per workspace directory is the full drain.
    expect(hoisted.readDirectory.mock.calls.length).toBe(WORKSPACE_COUNT + 1);
  });
});
