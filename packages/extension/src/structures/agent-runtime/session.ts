import { createAgentSessionFromServices, SessionManager } from '@earendil-works/pi-coding-agent';

import { applySessionOverrides, readAppSettings } from '@pi-code/extension/core/settings';
import { loadMcpConfig, setActiveMcpConfig } from '@pi-code/extension/structures/agent-runtime/mcp/config';
import { mcpGateway } from '@pi-code/extension/structures/agent-runtime/mcp/manager';
import { createAgentResources } from '@pi-code/extension/structures/agent-runtime/resource';
import { CORE_TOOLS } from '@pi-code/extension/structures/tool-call';
import { mcpTool } from '@pi-code/extension/structures/tool-call/mcp';
import { spawnSubagentTool } from '@pi-code/extension/structures/tool-call/spawn-subagent';
import { isProjectTrusted } from '@pi-code/extension/utilities/vscode';

import type { AgentSession, AgentSessionServices, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { McpConfig } from '@pi-code/extension/structures/agent-runtime/mcp/config';
import type { ToolName } from '@pi-code/shared/core/types';

export interface CreatedSession {
  readonly session: AgentSession;
  readonly services: AgentSessionServices;
}

export async function buildSession(cwd: string, sessionManager: SessionManager, customTools: readonly ToolDefinition[]): Promise<CreatedSession> {
  const services = await createAgentResources(cwd);
  const { session } = await createAgentSessionFromServices({
    services,
    sessionManager,
    tools: customTools.map((tool) => tool.name as ToolName),
    customTools: [...customTools],
  });
  applySessionOverrides(session);
  return { session, services };
}

export async function createSession(cwd: string, sessionPath?: string): Promise<CreatedSession> {
  const sessionManager = sessionPath ? SessionManager.open(sessionPath) : SessionManager.create(cwd);
  const settings = readAppSettings();

  // Publishes the loaded servers for the system prompt and spawns autorun
  // servers immediately, in parallel with the rest of session setup. Failed
  // starts are logged and retried by that server's first tool call.
  let mcpReady: Promise<McpConfig>;
  if (settings.enableMcpTool) {
    mcpReady = loadMcpConfig(cwd, { trusted: isProjectTrusted(cwd) }).then((servers) => {
      setActiveMcpConfig(servers);
      void mcpGateway.preconnect(servers, cwd);
      return servers;
    });
  } else {
    setActiveMcpConfig({});
    mcpReady = Promise.resolve({});
  }

  const disabledTools: Set<ToolName> = new Set();
  if (!settings.enableTodoTool) disabledTools.add('update_todo');
  if (!settings.enableAskQuestionTool) disabledTools.add('ask_question');
  if (!settings.enableSubagentTool) disabledTools.add('spawn_subagent');

  // The annotation widens the element type so the MCP proxy can be pushed below.
  const enabledTools: ToolDefinition[] = [...CORE_TOOLS, spawnSubagentTool].filter((tool) => !disabledTools.has(tool.name as ToolName));

  // The MCP gateway is inert without configuration, so the config itself
  // decides whether the proxy tool exists at all.
  const mcpServers = await mcpReady;
  if (Object.keys(mcpServers).length > 0) enabledTools.push(mcpTool);

  return buildSession(cwd, sessionManager, enabledTools);
}
