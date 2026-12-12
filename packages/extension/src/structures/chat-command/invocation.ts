import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseCommandArgs, stripFrontmatter, substituteArgs } from '@earendil-works/pi-coding-agent';

import { appendHiddenMessage } from '@pi-code/extension/structures/agent-runtime/helpers/agent-message';
import { logger } from '@pi-code/shared/core/logger';
import { BUILTIN_COMMANDS } from '@pi-code/shared/utilities/commands';
import { standardizePath } from '@pi-code/shared/utilities/common';
import { wrapCodeBlock } from '@pi-code/shared/utilities/markdown';

import type { AgentSession, PromptTemplate, ResourceLoader, Skill } from '@earendil-works/pi-coding-agent';
import type { CommandItem } from '@pi-code/shared/core/protocol';

export const SKILL_COMMAND_PREFIX = '/skill:';
export const PROMPT_COMMAND_PREFIX = '/prompt:';
const SKILL_CONTENT_TYPE = 'skill_content';
const PROMPT_CONTENT_TYPE = 'prompt_content';

interface MatchedInvocation {
  readonly name: string;
  readonly args: string;
}

// Splits a `/prefix:name args` command into the invoked name and the raw tail.
function matchInvocation(text: string, prefix: string): MatchedInvocation | null {
  if (!text.startsWith(prefix)) return null;

  const remainder = text.slice(prefix.length);
  const spaceIndex = remainder.indexOf(' ');
  const name = spaceIndex === -1 ? remainder : remainder.slice(0, spaceIndex);
  return { name, args: spaceIndex === -1 ? '' : remainder.slice(spaceIndex + 1) };
}

export function matchSkillInvocation(text: string): string | null {
  const matched = matchInvocation(text, SKILL_COMMAND_PREFIX);
  return matched !== null && matched.name.length > 0 ? matched.name : null;
}

interface MatchedPrompt extends PromptTemplate {
  readonly args: string;
}

export function matchPromptInvocation(text: string, prompts: readonly PromptTemplate[]): MatchedPrompt | null {
  const matched = matchInvocation(text, PROMPT_COMMAND_PREFIX);
  if (!matched || matched.name.length === 0) return null;

  const prompt = prompts.find((candidate) => candidate.name === matched.name);
  if (!prompt) return null;
  return { ...prompt, args: matched.args };
}

export function buildSkillBlock(name: string, filePath: string, content: string): string {
  const baseDir = dirname(filePath);
  return [
    `## Skill: ${name}`,
    '',
    `Location: ${standardizePath(filePath)}`,
    `References are relative to ${standardizePath(baseDir)}.`,
    '',
    wrapCodeBlock(content, 'markdown'),
  ].join('\n');
}

export function buildPromptBlock(prompt: PromptTemplate, content: string): string {
  return [`## Prompt: ${prompt.name}`, '', `Location: ${standardizePath(prompt.filePath)}`, '', wrapCodeBlock(content, 'markdown')].join('\n');
}

interface RuntimeResources {
  readonly skills: readonly Skill[];
  readonly prompts: readonly PromptTemplate[];
}

async function injectSkillMessage(session: AgentSession, skills: readonly Skill[], text: string): Promise<void> {
  const matched = matchSkillInvocation(text);
  if (!matched) return;

  const skill = skills.find((candidate) => candidate.name === matched);
  if (!skill) return;

  let body: string;
  try {
    const raw = await readFile(skill.filePath, 'utf-8');
    body = stripFrontmatter(raw).trim();
  } catch (err) {
    logger.warn(`Failed to read skill "${skill.name}" at ${skill.filePath}:`, err);
    return;
  }

  appendHiddenMessage(session, SKILL_CONTENT_TYPE, buildSkillBlock(skill.name, skill.filePath, body));
}

async function injectPromptMessage(session: AgentSession, prompts: readonly PromptTemplate[], text: string): Promise<void> {
  const matched = matchPromptInvocation(text, prompts);
  if (!matched) return;

  const content = substituteArgs(matched.content, parseCommandArgs(matched.args));
  appendHiddenMessage(session, PROMPT_CONTENT_TYPE, buildPromptBlock(matched, content));
}

export async function injectResourceMessages(session: AgentSession, resources: RuntimeResources, text: string): Promise<void> {
  await injectSkillMessage(session, resources.skills, text);
  await injectPromptMessage(session, resources.prompts, text);
}

export function collectCommands(loader: ResourceLoader): CommandItem[] {
  const promptPrefix = PROMPT_COMMAND_PREFIX.slice(1);
  const skillPrefix = SKILL_COMMAND_PREFIX.slice(1);

  const builtins = BUILTIN_COMMANDS.map<CommandItem>((command) => ({
    name: command.name,
    source: 'builtin',
    description: command.description,
  }));

  const prompts = loader.getPrompts().prompts.map<CommandItem>((prompt) => ({
    name: `${promptPrefix}${prompt.name}`,
    source: 'prompt',
    description: prompt.description,
  }));

  const skills = loader.getSkills().skills.map<CommandItem>((skill) => ({
    name: `${skillPrefix}${skill.name}`,
    source: 'skill',
    description: skill.description,
  }));

  return [...builtins, ...prompts, ...skills].sort((a, b) => a.name.localeCompare(b.name));
}
