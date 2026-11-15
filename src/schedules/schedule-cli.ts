import { loadConfig } from '../config/config-file.js';
import type { CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { runSchedules } from './schedule-run.js';

export async function runScheduleCli({ values, positionals, output }: CliContext) {
  if (!values.config || !values.project || positionals.length !== 2 || positionals[1] !== 'run') throw new VerbRefusal('schedule run requires config and project');
  const result = await runSchedules(loadConfig(values.config), values.project, values['dry-run'] === true);
  output(result, () => result.messages.map(row => `${row.status} · ${row.role} · ${row.threadId}\n${row.message}\n`).join(''));
}
