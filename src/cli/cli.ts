import { commandRegistrations } from '../commands/registry.js';
import { withSelectedGithubIdentity } from '../github/app-identity.js';
import { prettyJson } from '../output/json.js';
import { selectInstallation } from './installation.js';
import { withConfigSnapshot } from '../config/file.js';
import { runContext } from './dispatch.js';
import * as help from './help.js';
import { schemaDocument } from './command-schema.js';
import { cliInput } from './input.js';
import { withThrottleCommand } from '../throttle/command.js';
import { withIssueInstallation } from '../publication/installation-issue-state.js';
import * as cliProgress from './progress.js';

/** CLI commands use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void | Promise<void> {
  const context = cliInput(args, write, true);
  if (context.values.help || context.command === 'help' || context.command === undefined) {
    if (context.values.format === 'json' && (!context.command || context.command === 'help')) context.write(JSON.stringify({ onboarding: help.onboardingHelp, commands: help.helpCatalog(context.values) }) + '\n');
    else context.write(help.cliHelp(context.command, context.values));
    return;
  }
  if (context.values.schema) { context.write(prettyJson(schemaDocument(context.command, context.values)) + '\n'); return; }
  return withConfigSnapshot(() => {
    const selected = selectInstallation(context);
    const command = context.command;
    const writesGithub = command === 'github-call' || commandRegistrations.some(entry => entry.name === command && entry.releasedWriter);
    const useIdentity = writesGithub && command !== 'task-ready' && command !== 'task-cleanup';
    return withSelectedGithubIdentity(useIdentity ? selected : undefined, () => withIssueInstallation(selected, () => cliProgress.withCliProgress(context, () => withThrottleCommand(context, () => runContext(context)))));
  });
}
