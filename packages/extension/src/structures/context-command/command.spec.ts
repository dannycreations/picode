import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Range } from 'vscode';

import { registerContextCommands } from '@pi-code/extension/structures/context-command/command';
import { COMMAND_IDS } from '@pi-code/shared/core/constants';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  editor: { current: null as any },
  showErrorMessage: vi.fn(),
  showInformationMessage: vi.fn(),
  showWarningMessage: vi.fn(),
  withProgress: vi.fn(),
  resolveSelectionFromDocument: vi.fn(),
  mapDiagnostics: vi.fn(),
  getWorkspaceCwd: vi.fn(),
  reportError: vi.fn(),
  toRelativePath: vi.fn(),
  statSync: vi.fn(),
  completeWithModel: vi.fn(),
  resolveCompletionTarget: vi.fn(),
  getDiagnostics: vi.fn(),
  executeCommand: vi.fn(),
  postMessage: vi.fn(),
}));

vi.mock('node:fs', () => ({ statSync: mocks.statSync }));

vi.mock('vscode', () => ({
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      mocks.handlers.set(id, handler);
      return { dispose: () => mocks.handlers.delete(id) };
    },
    executeCommand: mocks.executeCommand,
  },
  languages: {
    getDiagnostics: mocks.getDiagnostics,
  },
  ProgressLocation: { Notification: 15 },
  Range: class {
    constructor(
      public startLine: number,
      public startCharacter: number,
      public endLine: number,
      public endCharacter: number,
    ) {}

    public get isEmpty(): boolean {
      return this.startLine === this.endLine && this.startCharacter === this.endCharacter;
    }

    public intersection(other: {
      readonly startLine: number;
      readonly startCharacter: number;
      readonly endLine: number;
      readonly endCharacter: number;
    }): Range | undefined {
      const startIsOther = other.startLine > this.startLine || (other.startLine === this.startLine && other.startCharacter > this.startCharacter);
      const startLine = startIsOther ? other.startLine : this.startLine;
      const startCharacter = startIsOther ? other.startCharacter : this.startCharacter;
      const endIsOther = other.endLine < this.endLine || (other.endLine === this.endLine && other.endCharacter < this.endCharacter);
      const endLine = endIsOther ? other.endLine : this.endLine;
      const endCharacter = endIsOther ? other.endCharacter : this.endCharacter;
      if (startLine < endLine || (startLine === endLine && startCharacter < endCharacter)) {
        return new Range(startLine, startCharacter, endLine, endCharacter);
      }
      return undefined;
    }
  },
  window: {
    get activeTextEditor() {
      return mocks.editor.current;
    },
    showErrorMessage: mocks.showErrorMessage,
    showInformationMessage: mocks.showInformationMessage,
    showWarningMessage: mocks.showWarningMessage,
    withProgress: mocks.withProgress,
  },
}));

vi.mock('@pi-code/extension/core/prompt', () => ({ FILL_CODE_PROMPT: 'FILL_PROMPT', FIX_CODE_PROMPT: 'FIX_PROMPT' }));

vi.mock('@pi-code/extension/structures/agent-runtime/helpers/complete', () => ({
  completeWithModel: mocks.completeWithModel,
  resolveCompletionTarget: mocks.resolveCompletionTarget,
}));

vi.mock('@pi-code/extension/structures/context-command/helpers', async (importOriginal) => ({
  ...(await importOriginal()),
  mapDiagnostics: mocks.mapDiagnostics,
  resolveSelectionFromDocument: mocks.resolveSelectionFromDocument,
}));

vi.mock('@pi-code/extension/utilities/vscode', () => ({
  getWorkspaceCwd: mocks.getWorkspaceCwd,
  reportError: mocks.reportError,
  toRelativePath: mocks.toRelativePath,
}));

interface Replacement {
  readonly range: unknown;
  readonly text: string;
}

function createEditor() {
  const replacements: Replacement[] = [];
  return {
    replacements,
    document: {
      uri: { fsPath: '/ws/active.ts', path: '/ws/active.ts', scheme: 'file' },
      lineCount: 2,
      lineAt: () => ({ text: 'line' }),
    },
    edit: vi.fn(async (builder: (b: { replace: (range: unknown, text: string) => void }) => void) => {
      builder({
        replace: (range, text) => {
          replacements.push({ range, text });
        },
      });
      return true;
    }),
  };
}

function createToken() {
  const callbacks: Array<() => void> = [];
  return {
    token: {
      onCancellationRequested: (callback: () => void) => {
        callbacks.push(callback);
        return {};
      },
    },
    fireCancel: () => {
      for (const callback of callbacks) callback();
    },
  };
}

type ProgressTask = (progress: unknown, token: ReturnType<typeof createToken>['token']) => Promise<unknown>;

async function runFillCommand(): Promise<void> {
  const handler = mocks.handlers.get(COMMAND_IDS.fillCode);
  if (!handler) throw new Error(`${COMMAND_IDS.fillCode} is not registered`);
  await handler([]);
}

async function runFixCommand(): Promise<void> {
  const handler = mocks.handlers.get(COMMAND_IDS.fixCode);
  if (!handler) throw new Error(`${COMMAND_IDS.fixCode} is not registered`);
  await handler([]);
}

async function runAddToContext(args: unknown[]): Promise<void> {
  const handler = mocks.handlers.get(COMMAND_IDS.addToContext);
  if (!handler) throw new Error(`${COMMAND_IDS.addToContext} is not registered`);
  await handler(...args);
}

async function runMentionToContext(args: unknown[]): Promise<void> {
  const handler = mocks.handlers.get(COMMAND_IDS.mentionToContext);
  if (!handler) throw new Error(`${COMMAND_IDS.mentionToContext} is not registered`);
  await handler(...args);
}

function uri(fsPath: string) {
  return { fsPath, path: fsPath, scheme: 'file' };
}

describe('addToContext argument handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handlers.clear();
    mocks.editor.current = createEditor();
    mocks.resolveSelectionFromDocument.mockReturnValue({ filePath: 'test.ts', selectedText: 'old code', startLine: 1, endLine: 2 });
    registerContextCommands({ postMessage: mocks.postMessage });
  });

  it('falls back to the active editor when a menu passes a Uri instead of a selection', async () => {
    // Editor/context menus deliver the document Uri as the first argument.
    await runAddToContext([{ $mid: 1, fsPath: '/ws/test.ts', path: '/ws/test.ts', scheme: 'file' }]);

    expect(mocks.resolveSelectionFromDocument).toHaveBeenCalled();
    expect(mocks.postMessage).toHaveBeenCalledWith({
      type: 'set_chat_input',
      payload: { text: 'test.ts:1-2\n```\nold code\n```\n\n' },
    });
  });

  it('uses the selection passed by the code action unchanged', async () => {
    const passed = { filePath: 'other.ts', selectedText: 'kept', startLine: 3, endLine: 4 };
    await runAddToContext([passed]);

    expect(mocks.resolveSelectionFromDocument).not.toHaveBeenCalled();
    expect(mocks.postMessage).toHaveBeenCalledWith({
      type: 'set_chat_input',
      payload: { text: 'other.ts:3-4\n```\nkept\n```\n\n' },
    });
  });
});

describe('mentionToContext argument handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handlers.clear();
    mocks.editor.current = createEditor();
    mocks.statSync.mockReturnValue({ isDirectory: () => false });
    registerContextCommands({ postMessage: mocks.postMessage });
  });

  it('inserts a file mention from the explorer Uri and focuses chat', async () => {
    mocks.toRelativePath.mockReturnValue('src/index.ts');
    const target = uri('/ws/src/index.ts');

    await runMentionToContext([target, [target]]);

    expect(mocks.executeCommand).toHaveBeenCalledWith(COMMAND_IDS.chatViewFocus);
    expect(mocks.postMessage).toHaveBeenCalledWith({ type: 'set_chat_input', payload: { text: ' @src/index.ts ' } });
  });

  it('adds a trailing slash for a folder mention', async () => {
    mocks.toRelativePath.mockReturnValue('src');
    mocks.statSync.mockReturnValue({ isDirectory: () => true });
    const target = uri('/ws/src');

    await runMentionToContext([target, [target]]);

    expect(mocks.postMessage).toHaveBeenCalledWith({ type: 'set_chat_input', payload: { text: ' @src/ ' } });
  });

  it('inserts one mention per selected resource without duplicates', async () => {
    mocks.toRelativePath.mockImplementation((target: ReturnType<typeof uri>) => target.fsPath.replace('/ws/', ''));
    const first = uri('/ws/a.ts');
    const second = uri('/ws/b.ts');

    await runMentionToContext([first, [first, second]]);

    expect(mocks.postMessage).toHaveBeenCalledWith({ type: 'set_chat_input', payload: { text: ' @a.ts @b.ts ' } });
  });

  it('falls back to the active editor document when no Uri is passed', async () => {
    mocks.toRelativePath.mockReturnValue('active.ts');

    await runMentionToContext([]);

    expect(mocks.toRelativePath).toHaveBeenCalledWith(mocks.editor.current.document.uri);
    expect(mocks.postMessage).toHaveBeenCalledWith({ type: 'set_chat_input', payload: { text: ' @active.ts ' } });
  });

  it('does nothing when there is no Uri and no active editor', async () => {
    mocks.editor.current = null;

    await runMentionToContext([]);

    expect(mocks.postMessage).not.toHaveBeenCalled();
  });
});

describe('runInlineCompletion cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handlers.clear();
    mocks.editor.current = createEditor();
    mocks.getWorkspaceCwd.mockReturnValue('/ws');
    mocks.resolveSelectionFromDocument.mockReturnValue({ filePath: 'test.ts', selectedText: 'old code', startLine: 1, endLine: 2 });
    mocks.resolveCompletionTarget.mockResolvedValue({ runtime: {}, model: { contextWindow: 200_000, maxTokens: 4096 } });
    mocks.getDiagnostics.mockReturnValue([]);
    mocks.mapDiagnostics.mockImplementation((diagnostics: readonly unknown[]) => [...diagnostics]);
    mocks.withProgress.mockImplementation(async (_options: unknown, task: ProgressTask) => task({}, createToken().token));
    registerContextCommands({ postMessage: mocks.postMessage });
  });

  it('passes an abort signal and applies the generated replacement', async () => {
    mocks.completeWithModel.mockResolvedValue('generated code');

    await runFillCommand();

    expect(mocks.resolveCompletionTarget).toHaveBeenCalledWith('/ws');
    expect(mocks.completeWithModel).toHaveBeenCalledWith({}, expect.anything(), expect.stringContaining('FILL_PROMPT'), expect.any(AbortSignal));
    expect(mocks.editor.current.replacements).toEqual([{ range: expect.anything(), text: 'generated code' }]);
    expect(mocks.showInformationMessage).not.toHaveBeenCalled();
  });

  it('does not apply the replacement when cancelled after the response arrives', async () => {
    mocks.withProgress.mockImplementation(async (_options: unknown, task: ProgressTask) => {
      const handle = createToken();
      const running = task({}, handle.token);
      handle.fireCancel();
      return running;
    });
    // The response lands even though the user cancelled; the guard must drop it.
    mocks.completeWithModel.mockResolvedValue('late code');

    await runFillCommand();

    expect(mocks.editor.current.replacements).toHaveLength(0);
    expect(mocks.showInformationMessage).toHaveBeenCalledWith('Code generation cancelled.');
    expect(mocks.showErrorMessage).not.toHaveBeenCalled();
    expect(mocks.reportError).not.toHaveBeenCalled();
  });

  it('reports no error when the model request rejects because of the cancel', async () => {
    mocks.withProgress.mockImplementation(async (_options: unknown, task: ProgressTask) => {
      const handle = createToken();
      const running = task({}, handle.token);
      handle.fireCancel();
      return running;
    });
    // Resolving the completion target awaits first, so the signal is already
    // aborted when this mock runs. Returning a value exercises the same
    // cancelled-after-response guard the previous single-call mock reached.
    mocks.completeWithModel.mockImplementation(async () => 'unreachable');

    await runFillCommand();

    expect(mocks.reportError).not.toHaveBeenCalled();
    expect(mocks.showErrorMessage).not.toHaveBeenCalled();
    expect(mocks.showInformationMessage).toHaveBeenCalledWith('Code generation cancelled.');
    expect(mocks.editor.current.replacements).toHaveLength(0);
  });

  it('includes only diagnostics that overlap the selection, not one touching its endpoint', async () => {
    mocks.completeWithModel.mockResolvedValue('fixed code');
    // The mocked selection (lines 1-2) resolves to Range(0, 0)-(1, 4), since
    // the mocked document lines are four characters long.
    mocks.getDiagnostics.mockReturnValue([
      { range: new Range(0, 2, 0, 3), message: 'overlapping diagnostic', source: 'test', code: 'OVERLAP' },
      { range: new Range(1, 4, 1, 9), message: 'endpoint diagnostic', source: 'test', code: 'ENDPOINT' },
    ]);

    await runFixCommand();

    const prompt = mocks.completeWithModel.mock.calls[0]?.[2] as string;
    expect(prompt).toContain('overlapping diagnostic');
    expect(prompt).not.toContain('endpoint diagnostic');
  });
});
