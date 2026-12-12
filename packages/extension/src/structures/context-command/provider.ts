import { CodeAction, CodeActionKind, Selection } from 'vscode';

import { mapDiagnostics, resolveSelectionFromDocument } from '@pi-code/extension/structures/context-command/helpers';
import { COMMAND_IDS } from '@pi-code/shared/core/constants';

import type { CancellationToken, CodeActionContext, CodeActionProvider, CodeActionProviderMetadata, Range, TextDocument } from 'vscode';

function createAddToContextAction(kind: CodeActionKind, commandId: string, args: readonly unknown[]): CodeAction {
  const action = new CodeAction('Add to Pi Context', kind);
  action.command = {
    command: commandId,
    title: 'Add to Pi Context',
    arguments: [...args],
  };
  return action;
}

export class PiCodeActionProvider implements CodeActionProvider {
  public static readonly metadata: CodeActionProviderMetadata = {
    providedCodeActionKinds: [CodeActionKind.QuickFix, CodeActionKind.RefactorRewrite],
  };

  public provideCodeActions(document: TextDocument, range: Range | Selection, context: CodeActionContext, _token: CancellationToken): CodeAction[] {
    const selection = range instanceof Selection ? range : new Selection(range.start, range.end);
    const resolved = resolveSelectionFromDocument(document, selection);
    if (!resolved) {
      return [];
    }

    const actions: CodeAction[] = [];

    actions.push(createAddToContextAction(CodeActionKind.RefactorRewrite, COMMAND_IDS.addToContext, [resolved]));

    const diagnostics = context.diagnostics;
    if (diagnostics.length > 0) {
      // Map diagnostics to a clean JSON-serializable object format for the command
      const mappedDiagnostics = mapDiagnostics(diagnostics);
      const fixAction = createAddToContextAction(CodeActionKind.QuickFix, COMMAND_IDS.addProblemToContext, [resolved, mappedDiagnostics]);
      fixAction.isPreferred = true;
      actions.push(fixAction);
    }

    return actions;
  }
}
