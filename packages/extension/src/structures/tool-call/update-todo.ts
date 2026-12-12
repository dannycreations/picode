import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

import { runTool, toolResult } from '@pi-code/extension/structures/tool-call/helpers';
import { TODO_STATUSES } from '@pi-code/shared/utilities/todo';

import type { ToolName } from '@pi-code/shared/core/types';

const UpdateTodoSchema = Type.Object({
  todos: Type.Array(
    Type.Object({
      content: Type.String({ description: 'The task description.' }),
      status: Type.Enum(TODO_STATUSES, { description: `Current status (e.g., ${TODO_STATUSES.join(', ')}) of the task.` }),
    }),
    { description: 'Complete list in order; replaces the previous one.' },
  ),
});

export const updateTodoTool = defineTool({
  name: 'update_todo' as ToolName,
  label: 'Update Todo List',
  description: 'Replace the project task checklist to track progress.',
  parameters: UpdateTodoSchema,
  async execute(_toolCallId, params, _signal, onUpdate, _ctx) {
    return runTool(onUpdate, 'updating todo list', async () => toolResult('Todo list updated.', { todos: params.todos }));
  },
});
