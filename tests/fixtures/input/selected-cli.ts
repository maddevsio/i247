import { cliInput } from '../../../src/cli/cli-input.js';

/** Supply the config identity that dispatch normally adds before calling a handler. */
export function selectedCliInput(args: string[], write: (text: string) => void, validate = false, project = 'example') {
  const context = cliInput(args, write, validate);
  if (context.values.config) context.values.project = project;
  return context;
}
