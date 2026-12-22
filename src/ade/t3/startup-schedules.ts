import type { CliContext } from '../../cli/input.js';
import { loadConfig } from '../../config/file.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { renderScheduleHealth } from '../../schedules/schedule-health.js';
import { scheduleStatus } from '../../schedules/schedule-observations.js';
import { inspectT3Schedules, renderT3Schedule, selectT3Schedule } from './schedule-reconcile.js';
import { projectConfigADE } from '../../onboarding/startup-native.js';
import { renderScheduleRoutes, renderStartupRetry, renderPlanningHost, renderStartup, step, type StartupStep } from '../../onboarding/start.js';

export async function targetedScheduleReport(path: string | undefined, id: string, output: CliContext['output']) {
  if (!path) throw new VerbRefusal('diagnostics --id requires a configured installation.');
  const config = loadConfig(path);
  const [report] = await inspectT3Schedules(config, [selectT3Schedule(config, id)]);
  output(report, () => renderT3Schedule(report) + '\n');
}

export function startupScheduleReport(path: string, startup: StartupStep, output: CliContext['output']) {
  const selected = loadConfig(path);
  const config = startup.forcedADE ? projectConfigADE(selected, startup.forcedADE) : selected;
  const status = scheduleStatus(config, Date.now(), 't3');
  const t3 = status.schedules.filter(row => (row.effectiveBackend ?? row.desired.backend) === 't3' &&
    (row.desired.backend !== 'ade' || row.desired.enabled));
  if (!t3.length) {
    const ignored = new Set(startup.disabledSchedules?.map(row => row.id));
    return renderStartup(withDisabledSkipped(startup, status, ignored), output);
  }
  return inspectT3Schedules(config, t3).then(reports => {
    const schedules = reports.map(report => startup.forcedADE && report.next.startsWith('i247 schedule apply')
      ? { ...report, next: report.next + ' --override-config-ade' } : report);
    const local = status.schedules.filter(row => row.desired.backend === 'i247');
    const pending = schedules.find(report => report.status !== 'match');
    const localReady = local.every(row => ['active', 'disabled', 'stopped', 'completed'].includes(row.status));
    const ready = !pending && status.available && localReady && !status.loop.hint;
    const checked = ['Required standalone sessions are readable.', renderScheduleHealth({ ...status, schedules: local })].filter(Boolean).join('\n');
    const result = { ...startup, ...step(ready ? 'done' : 'schedules', checked, pending?.next ?? (ready ? 'done' : startup.next)), schedules };
    output(result, () => `${renderPlanningHost(result)}${renderScheduleRoutes(result)}checked: ${result.checked}\nstep: ${result.step}\n${schedules.map(renderT3Schedule).join('\n')}\nnext: ${result.next}\n${renderStartupRetry(result)}`);
  });
}

function withDisabledSkipped(startup: StartupStep, status: ReturnType<typeof scheduleStatus>, ignored: Set<string>) {
  if (!ignored.size) return startup;
  const schedules = status.schedules.filter(row => !ignored.has(row.id));
  const ready = status.available && !status.loop.hint && schedules.every(row => ['active', 'disabled', 'stopped', 'completed'].includes(row.status));
  return { ...startup, ...step(ready ? 'done' : startup.step, renderScheduleHealth({ ...status, schedules }), ready ? 'done' : startup.next) };
}
