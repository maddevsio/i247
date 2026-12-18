import { admitPortableOrca } from '../ade/orca/portable-schedule.js';
import { observedOrcaDigests } from '../ade/orca/digest-delivery.js';
import { admitOrcaSchedule, inspectOrcaSchedule, renderOrcaTimer } from '../ade/orca/schedule.js';
import { renderSensorDiagnostics } from '../sensors/sensor-diagnostics.js';
import { loadConfig } from '../config/file.js';
import type { CliContext } from '../cli/input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loopSchedules } from './schedule-loop.js';
import { runSchedules } from './schedule-run.js';
import { readFileSync } from 'node:fs';
import { bindScheduleObservation, scheduleStatus } from './schedule-observations.js';
import { renderScheduleHealth, renderSchedulerBlock } from './schedule-health.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { applyScheduleCli } from './schedule-apply.js';
import type { FactoryConfig } from '../config/config.js';

const schedulePositionals = 2;

function renderStatus(result: ReturnType<typeof scheduleStatus>) {
  const plans = result.schedules.filter(row => (row.effectiveBackend ?? row.desired.backend) === 't3').map(row =>
    `${row.id}: owner ${row.desired.owner}; audience ${row.desired.audience.join(', ')}; expected ${row.expected}\nmodel input: ${row.procedure.modelInput}\n${row.procedure.steps.join('\n')}`);
  const context = plans.length ? [`installation: ${result.installationId ?? 'unknown'}; desired revision: ${result.desiredRevision ?? 'unknown'}`] : [];
  const observed = result.loop.observation;
  const runtime = observed ? [`i247 schedule loop PID ${observed.pid} · running SHA ${observed.sha ?? 'unknown'}`,
    ...(observed.firstSuccess ? [`First successful pass at ${observed.firstSuccess}`] : [])] : [];
  const failure = observed?.failure;
  const pass = failure ? [`i247 Scheduler pass failed ${failure.count} consecutive time(s) · ${failure.at} · ${failure.reason}`] : [];
  const native = result.schedules.filter(row => row.desired.backend === 'ade').flatMap(row =>
    row.observations.map(observed => `${row.id}: ${observed.backend} timer ${observed.schedulerId} · observed ${observed.observedAt}`));
  return [renderScheduleHealth(result), ...native, ...runtime, ...pass, ...context, ...plans, ...(plans.length ? [result.hint] : [])].filter(Boolean).join('\n') + '\n';
}

function bindFromFile(config: FactoryConfig, values: CliContext['values']) {
  if (!values.config || !values.role || !values.session || !values['input-file'] || values['dry-run'] || values['tick-seconds']) throw new VerbRefusal('schedule bind requires trusted role/session and --input-file actual-receipt.json; no dry-run or loop options');
  requireReleasedWriter(config.githubReadiness?.testFixture === true, values.config, 'desired-config');
  let receipt: unknown;
  try { receipt = JSON.parse(readFileSync(values['input-file'], 'utf8')); }
  catch { throw new VerbRefusal('Supply a readable JSON backend receipt; no timer was created or changed'); }
  return bindScheduleObservation(config, { role: values.role, sessionId: values.session }, receipt);
}

function previewOptions(command: string, values: CliContext['values']) {
  if (values['override-config-ade'] && command !== 'apply') throw new VerbRefusal('--override-config-ade is available only with schedule apply.');
  const focused = command === 'run' && values['dry-run'] && values.id;
  if ((values.force || values.diagnostics || values.override !== undefined) && !focused) {
    throw new VerbRefusal('--force, --diagnostics and --override require schedule run --id with --dry-run');
  }
  if (!focused) {
    if (values.id && !['apply', 'admit'].includes(command)) throw new VerbRefusal('--id requires schedule apply or schedule run --dry-run');
    return;
  }
  return { id: focused, force: values.force === true, diagnostics: values.diagnostics === true,
    override: typeof values.override === 'string' ? values.override : undefined };
}

function validateRunOptions(values: CliContext['values']) {
  if (values['tick-seconds'] !== undefined) throw new VerbRefusal('--tick-seconds requires schedule loop');
}

type PassResult = Awaited<ReturnType<typeof runSchedules>>;

function renderPreview(preview: NonNullable<PassResult['preview']>) {
  const lines = preview.audiences.map(row => `${preview.id}/${row.role}: ${row.reason}`);
  const { interval, digestBudget, sensors } = preview.effective;
  const timing = Object.entries({ interval, digestBudget, ...sensors }).map(([key, value]) =>
    `${key}=${value?.milliseconds == null ? 'unset' : `${value.milliseconds}ms`} (${value?.source ?? 'not applicable'})`);
  if (preview.omittedSensors?.length) lines.push(`Omitted sensors: ${preview.omittedSensors.join(', ')}`);
  return [...lines, timing.join(' · '), renderSensorDiagnostics(preview.diagnostics ?? []).trimEnd()].filter(Boolean).join('\n') + '\n';
}

function reportPass(output: CliContext['output'], result: PassResult, block = '') {
  const preview = result.preview ? renderPreview(result.preview) : '';
  let blocked: string | undefined;
  if ('blocked' in result) blocked = result.blocked;
  if ('stopped' in result) blocked = 'Project stopped';
  const status = result.preview && blocked ? `${blocked}\n` : '';
  output(result, () => block + status + preview + result.messages.map(row => `${row.status} · ${row.role} · ${row.threadId}\n${row.message}\n`).join(''));
}

function runLoopCli(config: FactoryConfig, project: string, values: CliContext['values'], output: CliContext['output']) {
  const brief = values.format !== 'json' && values['dry-run'] !== true ? schedulerBrief() : undefined;
  const tick = values['tick-seconds'] === undefined ? undefined : Number(values['tick-seconds']);
  return loopSchedules(config, project, (result, active) => reportPass(output, result, brief?.(active)),
    tick, values['dry-run'] === true, values.config, brief && (active => output(null, () => brief(active))));
}

function reportStatus(config: FactoryConfig, output: CliContext['output']) {
  const result = scheduleStatus(config);
  const orca = result.schedules.filter(row => row.desired.backend === 'orca').map(row => inspectOrcaSchedule(config, row.id));
  const orcaDigests = result.schedules.some(row => row.desired.backend === 'i247' &&
    row.recipients.some(target => 'backend' in target && target.backend === 'orca')) ? observedOrcaDigests(config.root) : [];
  const projected = { ...result, ...(orca.length && { orca }), ...(orcaDigests.length && { orcaDigests }) };
  output(projected, () => renderStatus(result) + orca.map(renderOrcaTimer).join('') +
    orcaDigests.map(row => `${row.schedule}: ${row.role} · Orca ${row.sessionId} · firing ${row.at} · request ${row.requestId ?? 'unknown'} · role turn: ${row.turn}\n`).join(''));
}

function admitFromCli(config: FactoryConfig, values: CliContext['values']) {
  if (!values.id || values['input-file'] || values['dry-run'] || values['tick-seconds'] || values.project !== config.id) {
    throw new VerbRefusal('schedule admit requires the selected installation and schedule ID');
  }
  if (!admitPortableOrca(config, values.id)) return admitOrcaSchedule(config, values.id);
}

export async function runScheduleCli({ values, positionals, output }: CliContext) {
  if (!values.config || !values.project || positionals.length !== schedulePositionals || !['run', 'loop', 'status', 'bind', 'apply', 'admit'].includes(positionals[1])) throw new VerbRefusal('schedule run|loop|status|bind|apply requires config and project');
  const preview = previewOptions(positionals[1], values);
  const config = loadConfig(values.config);
  if (positionals[1] === 'admit') {
    return admitFromCli(config, values);
  }
  if (positionals[1] === 'apply') return applyScheduleCli(config, values, output);
  if (positionals[1] === 'bind') {
    const result = bindFromFile(config, values);
    output(result, () => `schedule receipt ${result.changed ? 'recorded' : 'unchanged'}; no timer was created, enabled or restarted\n`);
    return;
  }
  if (values['input-file']) throw new VerbRefusal('--input-file requires schedule bind');
  if (positionals[1] === 'status') {
    if (values['tick-seconds'] || values['dry-run']) throw new VerbRefusal('schedule status observes only; no loop or execution options');
    reportStatus(config, output);
    return;
  }
  if (positionals[1] === 'loop') return runLoopCli(config, values.project, values, output);
  validateRunOptions(values);
  reportPass(output, await runSchedules(config, values.project, values['dry-run'] === true, { preview }));
}

function schedulerBrief() {
  let previous = '';
  return (active: FactoryConfig) => {
    const block = renderSchedulerBlock(scheduleStatus(active));
    const changed = block !== previous;
    previous = block;
    return changed && block ? block + '\n' : '';
  };
}
