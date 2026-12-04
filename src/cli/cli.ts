import { prettyJson } from '../output/json.js';
import { selectInstallation } from './cli-installation.js';
import { withConfigSnapshot } from '../config/config-file.js';
import { runContext } from './cli-dispatch.js';
import * as help from './cli-help.js';
import { schemaDocument } from './command-schema.js';
import { cliInput } from './cli-input.js';
import { withThrottleCommand } from '../throttle/throttle-command.js';
import { withIssueInstallation } from '../publication/installation-issue-state.js';
import * as cliProgress from './cli-progress.js';

/** CLI commands use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void | Promise<void> {
  const context = cliInput(args, write, true);
  if (context.values.help || context.command === 'help' || context.command === undefined) {
    if (context.values.format === 'json' && (!context.command || context.command === 'help')) context.write(JSON.stringify({ commands: help.helpCatalog(context.values) }) + '\n');
    else context.write(help.cliHelp(context.command, context.values));
    return;
  }
  if (context.values.schema) { context.write(prettyJson(schemaDocument(context.command, context.values)) + '\n'); return; }
  return withConfigSnapshot(() => {
    const selected = selectInstallation(context);
    return withIssueInstallation(selected, () => cliProgress.withCliProgress(context, () => withThrottleCommand(context, () => runContext(context))));
  });
}
