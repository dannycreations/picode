import { askQuestionTool } from '@pi-code/extension/structures/tool-call/ask-question';
import { deleteFileTool } from '@pi-code/extension/structures/tool-call/delete-file';
import { editFileTool } from '@pi-code/extension/structures/tool-call/edit-file';
import { executeCommandTool } from '@pi-code/extension/structures/tool-call/execute-command';
import { readFileTool } from '@pi-code/extension/structures/tool-call/read-file';
import { updateTodoTool } from '@pi-code/extension/structures/tool-call/update-todo';
import { writeFileTool } from '@pi-code/extension/structures/tool-call/write-file';

export const CORE_TOOLS = [deleteFileTool, editFileTool, readFileTool, writeFileTool, executeCommandTool, askQuestionTool, updateTodoTool] as const;

export const READ_ONLY_TOOLS = ['read_file', 'execute_command'] as const;
export const MUTATING_TOOLS = ['write_file', 'edit_file', 'delete_file'] as const;

export type SubagentToolName = (typeof READ_ONLY_TOOLS)[number] | (typeof MUTATING_TOOLS)[number];

export function subagentTools(mutate: boolean): readonly SubagentToolName[] {
  return mutate ? [...READ_ONLY_TOOLS, ...MUTATING_TOOLS] : READ_ONLY_TOOLS;
}
