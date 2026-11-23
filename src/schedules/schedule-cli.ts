import { loadConfig } from '../config/config-file.js';
import type { CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loopSchedules } from './schedule-loop.js';
import { runSchedules } from './schedule-run.js';
import { readFileSync } from 'node:fs';
import { bindScheduleObservation, scheduleStatus } from './schedule-observations.js';
import { renderScheduleHealth } from './schedule-health.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import type { FactoryConfig } from '../config/config.js';

const schedulePositionals = 2;

function renderStatus(result: ReturnType<typeof scheduleStatus>) {
  const plans = result.schedules.filter(row => row.desired.backend === 't3').map(row =>
    `${row.id}: owner ${row.desired.owner}; audience ${row.desired.audience.join(', ')}; expected ${row.expected}\nmodel input: ${row.procedure.modelInput}\n${row.procedure.steps.join('\n')}`);
  return [`installation: ${result.installationId ?? 'unknown'}; desired revision: ${result.desiredRevision ?? 'unknown'}`, renderScheduleHealth(result), ...plans, result.hint].join('\n') + '\n';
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
  const report = (result: Awaited<ReturnType<typeof runSchedules>>) => output(result, () => result.messages.map(row => `${row.status} · ${row.role} · ${row.threadId}\n${row.message}\n`).join(''));
  if (positionals[1] === 'loop') {
    const reused = await loopSchedules(config, values.project, report, values['tick-seconds'] === undefined ? undefined : Number(values['tick-seconds']), values['dry-run'] === true, values.config);
    if (reused) output(reused, () => `Reusing verified i247 scheduler PID ${reused.pid}; instance ${reused.processIdentity.instance}; installation ${reused.processIdentity.installation}; backend ${reused.processIdentity.backend}; no second loop started\n`
      + `recorded loop acceptance (unbound): ${reused.configuration.recordedLoopAcceptedRevision ?? 'unknown'}\ndesired revision: ${reused.configuration.desiredRevision}\nadoption: ${reused.configuration.adoption}; configuration consumption by this process: ${reused.configuration.consumption}\n`);
  }
  else report(await runSchedules(config, values.project, values['dry-run'] === true, runOptions(values)));
}
