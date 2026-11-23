import { loadConfig } from '../config/config-file.js';
import type { CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loopSchedules } from './schedule-loop.js';
import { runSchedules } from './schedule-run.js';
import { readFileSync } from 'node:fs';
import { bindScheduleObservation, scheduleStatus } from './schedule-observations.js';
import { renderScheduleHealth, renderSchedulerBlock } from './schedule-health.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import type { FactoryConfig } from '../config/config.js';

const schedulePositionals = 2;

function renderStatus(result: ReturnType<typeof scheduleStatus>) {
  const plans = result.schedules.filter(row => row.desired.backend === 't3').map(row =>
    `${row.id}: owner ${row.desired.owner}; audience ${row.desired.audience.join(', ')}; expected ${row.expected}\nmodel input: ${row.procedure.modelInput}\n${row.procedure.steps.join('\n')}`);
  const context = plans.length ? [`installation: ${result.installationId ?? 'unknown'}; desired revision: ${result.desiredRevision ?? 'unknown'}`] : [];
  return [renderScheduleHealth(result), ...context, ...plans, ...(plans.length ? [result.hint] : [])].filter(Boolean).join('\n') + '\n';
}

function bindFromFile(config: FactoryConfig, values: CliContext['values']) {
  if (!values.config || !values.role || !values.session || !values['input-file'] || values['dry-run'] || values['tick-seconds']) throw new VerbRefusal('schedule bind requires trusted role/session and --input-file actual-receipt.json; no dry-run or loop options');
  requireReleasedWriter(config.githubReadiness?.testFixture === true, values.config, 'desired-config');
  let receipt: unknown;
  try { receipt = JSON.parse(readFileSync(values['input-file'], 'utf8')); }
  catch { throw new VerbRefusal('Supply a readable JSON backend receipt; no timer was created or changed'); }
  return bindScheduleObservation(config, { role: values.role, sessionId: values.session }, receipt);
}

function runOptions(values: CliContext['values']) {
  if (values['tick-seconds'] !== undefined) throw new VerbRefusal('--tick-seconds requires schedule loop');
  return { sendOwnerNow: values['send-owner-now'] === true };
}

export async function runScheduleCli({ values, positionals, output }: CliContext) {
  if (!values.config || !values.project || positionals.length !== schedulePositionals || !['run', 'loop', 'status', 'bind'].includes(positionals[1])) throw new VerbRefusal('schedule run|loop|status|bind requires config and project');
  if (values['send-owner-now'] && positionals[1] !== 'run') throw new VerbRefusal('--send-owner-now requires schedule run');
  const config = loadConfig(values.config);
  if (positionals[1] === 'bind') {
    const result = bindFromFile(config, values);
    output(result, () => `schedule receipt ${result.changed ? 'recorded' : 'unchanged'}; no timer was created, enabled or restarted\n`);
    return;
  }
  if (values['input-file']) throw new VerbRefusal('--input-file requires schedule bind');
  if (positionals[1] === 'status') {
    if (values['tick-seconds'] || values['dry-run']) throw new VerbRefusal('schedule status observes only; no loop or execution options');
    const result = scheduleStatus(config);
    output(result, () => renderStatus(result));
    return;
  }
  const report = (result: Awaited<ReturnType<typeof runSchedules>>, block = '') => output(result, () => block
    + result.messages.map(row => `${row.status} · ${row.role} · ${row.threadId}\n${row.message}\n`).join(''));
  if (positionals[1] === 'loop') {
    let previous = '';
    const loopReport: (result: Awaited<ReturnType<typeof runSchedules>>, active: FactoryConfig) => void = (result, active) => {
      if (values.format === 'json' || result.dryRun) return report(result);
      const block = renderSchedulerBlock(scheduleStatus(active));
      report(result, block && block !== previous ? block + '\n' : '');
      previous = block;
    };
    await loopSchedules(config, values.project, loopReport, values['tick-seconds'] === undefined ? undefined : Number(values['tick-seconds']), values['dry-run'] === true, values.config);
  }
  else report(await runSchedules(config, values.project, values['dry-run'] === true, runOptions(values)));
}
