import { loadConfig } from '../config/config-file.js';
import type { CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loopSchedules } from './schedule-loop.js';
import { runSchedules } from './schedule-run.js';

export async function runScheduleCli({ values, positionals, output }: CliContext) {
  if (!values.config || !values.project || positionals.length !== 2 || !['run', 'loop'].includes(positionals[1])) throw new VerbRefusal('schedule run|loop requires config and project');
  const config = loadConfig(values.config);
  const report = (result: Awaited<ReturnType<typeof runSchedules>>) => output(result, () => result.messages.map(row => `${row.status} · ${row.role} · ${row.threadId}\n${row.message}\n`).join(''));
  if (positionals[1] === 'loop') await loopSchedules(config, values.project, report, values['tick-seconds'] === undefined ? undefined : Number(values['tick-seconds']), values['dry-run'] === true);
  else {
    if (values['tick-seconds'] !== undefined) throw new VerbRefusal('--tick-seconds requires schedule loop');
    report(await runSchedules(config, values.project, values['dry-run'] === true));
  }
}
