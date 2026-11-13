import type { CliContext } from './cli-input.js';
import { commandRegistrations } from '../commands/registry.js';
import { callGithubTool } from './cli-github-call.js';
import { admitCliWriter } from './cli-admission.js';

const handlers = new Map(await Promise.all(commandRegistrations.map(async entry => [entry.name, await entry.load()] as const)));

export function runContext(context: CliContext): void | Promise<void> {
  if (!context.command.startsWith('harness-')) admitCliWriter(context);
  if (context.command === 'github-call') return callGithubTool(context);
  return handlers.get(context.command)!(context);
}
