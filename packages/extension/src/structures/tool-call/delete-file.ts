import { rm, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineTool, getCwdRelativePath } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

import { runFileMutation, runTool, toolError, toolResult } from '@pi-code/extension/structures/tool-call/helpers';
import { isEnoent } from '@pi-code/extension/utilities/fs';
import { standardizePath } from '@pi-code/shared/utilities/common';

import type { Stats } from 'node:fs';
import type { ToolName } from '@pi-code/shared/core/types';

export const deleteFileTool = defineTool({
  name: 'delete_file' as ToolName,
  label: 'Delete File',
  description: 'Delete a file or directory permanently from the workspace. This action cannot be undone.',
  parameters: Type.Object({
    path: Type.String({ description: 'Workspace-relative path of the file or directory.' }),
  }),
  async execute(_toolCallId, params, signal, onUpdate, ctx) {
    const workspaceRoot = resolve(ctx.cwd);
    return runTool(onUpdate, 'deleting file', () =>
      runFileMutation(ctx.cwd, params.path, 'deleting file', signal, async (resolvedPath) => {
        if (getCwdRelativePath(workspaceRoot, resolvedPath) !== undefined) {
          return toolError(`Error: refusing to delete "${standardizePath(params.path)}" because it contains the workspace root.`);
        }

        let stats: Stats;
        try {
          stats = await stat(resolvedPath);
        } catch (err) {
          if (isEnoent(err)) {
            return toolError(`Error: \`path\` does not exist: ${standardizePath(params.path)}`);
          }
          throw err;
        }

        if (stats.isDirectory()) {
          await rm(resolvedPath, { recursive: true, force: true });
          return toolResult(`Deleted directory: ${standardizePath(params.path)}`);
        }

        await unlink(resolvedPath);
        return toolResult(`Deleted file: ${standardizePath(params.path)}`);
      }),
    );
  },
});
