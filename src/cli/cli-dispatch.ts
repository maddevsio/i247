import { acceptConfiguration } from '../config/state/config-adoption.js';
import { policyNotices } from '../policy/turn-notices.js';
import { withActionSensors } from '../sensors/action-sensors.js';
import type { CliContext } from './cli-input.js';
import { commandRegistrations } from '../commands/registry.js';
import { callGithubTool } from './cli-github-call.js';
import { admitCliWriter } from './cli-admission.js';

const handlers = new Map(await Promise.all(commandRegistrations.map(async entry => [entry.name, await entry.load()] as const)));

export function runContext(context: CliContext): void | Promise<void> {
  if (!context.command.startsWith('harness-')) {
    const admitted = admitCliWriter(context);
    if (admitted) acceptConfiguration(admitted, 'cli');
  }
  const result = withActionSensors(context, () => context.command === 'github-call' ? callGithubTool(context) : handlers.get(context.command)!(context));
  policyNotices(context);
  return result;
}
