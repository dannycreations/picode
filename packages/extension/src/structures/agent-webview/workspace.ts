import { isAbsolute } from 'node:path';
import { commands, Position, Range, Selection, TextEditorRevealType, Uri, window, workspace } from 'vscode';

import { SESSION_FILE_UNAVAILABLE } from '@pi-code/extension/structures/agent-webview/session';
import { extensionForMimeType, parseBase64DataUrl } from '@pi-code/extension/utilities/codec';

import type { TextEditor } from 'vscode';
import type { Attachment } from '@pi-code/shared/core/types';

const CHANGE_EDITOR_ATTEMPTS = 10;
const CHANGE_EDITOR_RETRY_MS = 50;

export async function openFile(cwd: string, relativePath: string, line?: number): Promise<void> {
  const uri = resolveTargetUri(cwd, relativePath);
  const doc = await workspace.openTextDocument(uri);
  const target = line ? doc.validateRange(new Range(new Position(line - 1, 0), new Position(line - 1, 0))) : undefined;
  await window.showTextDocument(uri, { selection: target && new Selection(target.start, target.end) });
}

export async function openFileInChanges(cwd: string, relativePath: string, line?: number): Promise<void> {
  const uri = resolveTargetUri(cwd, relativePath);

  let editor: TextEditor | undefined;
  try {
    await commands.executeCommand('git.openChange', uri);
    editor = await findEditorForUri(uri);
  } catch {
    // Git extension unavailable.
    editor = undefined;
  }
  if (!editor) {
    // No diff view appeared (Git extension unavailable, or nothing to show
    // such as an untracked file): fall back to a plain editor open.
    await openFile(cwd, relativePath, line);
    return;
  }

  if (line === undefined) return;
  const pos = new Position(Math.max(0, line - 1), 0);
  editor.selection = new Selection(pos, pos);
  editor.revealRange(new Range(pos, pos), TextEditorRevealType.InCenter);
}

export async function openRawTask(sessionFilePath?: string): Promise<void> {
  if (!sessionFilePath) {
    window.showWarningMessage('No session file path found for this task.');
    return;
  }

  try {
    const doc = await workspace.openTextDocument(Uri.file(sessionFilePath));
    await window.showTextDocument(doc);
  } catch {
    window.showWarningMessage(SESSION_FILE_UNAVAILABLE);
  }
}

export async function openAttachment(storageUri: Uri, attachment: Attachment): Promise<void> {
  const attachmentsUri = Uri.joinPath(storageUri, 'attachments');

  let target: Uri;
  let write: () => Thenable<void>;

  // Reuse a fixed filename so each open overwrites the last instead of
  // accumulating a file per open in globalStorage.
  if (attachment.kind === 'image') {
    const parts = parseBase64DataUrl(attachment.dataUrl);
    if (!parts) return;

    target = Uri.joinPath(attachmentsUri, `pi-code-image.${extensionForMimeType(parts.mimeType)}`);
    write = () => writeBase64DataUrl(target, parts.data);
  } else {
    target = Uri.joinPath(attachmentsUri, 'pi-code-text.txt');
    write = () => workspace.fs.writeFile(target, Buffer.from(attachment.content, 'utf-8'));
  }

  await workspace.fs.createDirectory(attachmentsUri);
  await write();
  await commands.executeCommand('vscode.open', target);
}

export async function saveImage(dataUrl: string, filename: string): Promise<void> {
  const uri = await window.showSaveDialog({
    defaultUri: Uri.file(filename),
    filters: { 'PNG Images': ['png'] },
  });
  if (!uri) return;

  const parts = parseBase64DataUrl(dataUrl);
  if (!parts) return;
  await writeBase64DataUrl(uri, parts.data);
}

async function writeBase64DataUrl(uri: Uri, data: string): Promise<void> {
  await workspace.fs.writeFile(uri, Buffer.from(data, 'base64'));
}

async function findEditorForUri(uri: Uri): Promise<TextEditor | undefined> {
  const targetFsPath = uri.fsPath;
  for (let attempt = 0; attempt < CHANGE_EDITOR_ATTEMPTS; attempt++) {
    const editor = window.activeTextEditor;
    // The diff editor's active side carries a `git:`-schemed URI (index or HEAD version) rather
    // than the plain file URI for staged changes, so match on the file path, not the full URI.
    if (editor && editor.document.uri.fsPath === targetFsPath) {
      return editor;
    }
    if (attempt < CHANGE_EDITOR_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, CHANGE_EDITOR_RETRY_MS));
    }
  }
  return undefined;
}

function resolveTargetUri(cwd: string, relativePath: string): Uri {
  return isAbsolute(relativePath) ? Uri.file(relativePath) : Uri.joinPath(Uri.file(cwd), relativePath);
}
