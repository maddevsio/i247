import { withConfigSnapshot } from '../config/config-file.js';
import { runContext } from './cli-dispatch.js';
import { cliHelp } from './cli-help.js';
import { schemaDocument } from './command-schema.js';
import { cliInput } from './cli-input.js';
import { withThrottleCommand } from '../throttle/throttle-command.js';
import * as cliProgress from './cli-progress.js';

/** CLI commands use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void | Promise<void> {
  const context = cliInput(args, write, true);
  if (context.values.help || context.command === 'help' || context.command === undefined) { context.write(cliHelp(context.command)); return; }
  if (context.values.schema) { context.write(JSON.stringify(schemaDocument(context.command, context.values), null, 2) + '\n'); return; }
  return withConfigSnapshot(() => cliProgress.withCliProgress(context, () => withThrottleCommand(context, () => runContext(context))));
}
