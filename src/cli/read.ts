import { resolveCaller, type Caller } from '../ade/caller.js';
import { checkStartupReport, startupReportHint } from '../bootstrap/startup-report.js';
import { prettyJson } from '../output/json.js';
import { briefingMode } from '../bootstrap/briefing-mode.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import type { FactoryConfig } from '../config/config.js';
import { assertProject } from '../config/project-identity.js';
import { configurationContext } from '../policy/config-application-context.js';
import * as adrOwner from '../adr/project.js';
import { briefingRules } from '../bootstrap/briefing-rules.js';
import * as githubContext from './github-cli-context.js';
import * as taskStatus from '../task/status.js';
import { renderBriefingSection } from '../bootstrap/render-briefing.js';
import * as boardOwner from '../board/board.js';
import { throttleBoard } from '../throttle/board.js';
import { readStartupBriefing, startupContext } from '../bootstrap/bootstrap.js';
import * as commands from './command-catalog.js';
import { loadConfig } from '../config/file.js';
export { showHandover } from './handover.js';
import { renderBoard } from '../board/render-board.js';
import * as cliOutput from './render-cli.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import * as sensors from '../sensors/sensor-alerts.js';
import { requireCliOptions, type CliContext } from './input.js';

import { taskCheckout } from '../task/checkout.js';
import { checkBriefingPlan, renderBriefingPlan, validateBriefingPlan } from '../preflight/cli.js';
import { augmentSenseReport } from '../sensors/sense.js';
import { observeT3LaunchProfiles } from '../bootstrap/t3-launch-profiles.js';

function advisedBoard(config: FactoryConfig, project: string) {
  const board = throttleBoard(config, project, boardOwner.projectBoard(config, project));
  return augmentSenseReport(config, board, { now: Date.now(), board, facts: board.tasks.map(task => task.facts),
    capacity: undefined, runtime: null, core: undefined });
}

const helpPositionals = 2;

export function showCommandHelp(context: CliContext) {
  const { values, positionals, name, output } = context;
  if (!values.config || !values.project || !values.role || positionals.length !== helpPositionals) throw new VerbRefusal('command-help requires config, project, role and command');
  const config = loadConfig(values.config);
  assertProject(config, values.project!);
  const result = commands.commandHelp(config, values.role, name!, values.project, values.config, resolveCaller().backend);
  output(result, () => cliOutput.renderHelp(result));
  return;

}

export function showBoard(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project'], ['config', 'project', 'format'], 'board requires config and project; no extra arguments');
  const { output } = context;
  const config = loadConfig(values.config);
  const board = advisedBoard(config, values.project);
  return sensors.withSensorAlerts(config, values.project, undefined, sensorAlerts => {
    const report = { ...board, sensorAlerts };
    output(report, () => renderBoard(report));
  });

}

export function showBriefing(invocation: CliContext) {
  const { values, explicitConfig, positionals, write } = invocation;
  if (!values.config || !values.role || !values.project) throw new VerbRefusal('briefing requires --config PATH --role ROLE');
  if (values['check-startup']) return checkStartupReport(invocation, positionals.length);
  if (positionals.length !== 1) throw new VerbRefusal('briefing accepts only --config and --role; task context is optional separate input');
  if (values.session !== undefined) throw new VerbRefusal('briefing requires schema-valid input; --session is supported only with --check-startup. Use i247 briefing --role ROLE [--issue N] or i247 briefing --role ROLE --check-startup PATH --session ID');
  validateBriefingPlan(values);
  const mode = briefingMode(values);
  const config = mode.live ? loadConfig(values.config) : readTrackedConfig(values.config);
  const caller = resolveCaller();
  if (values['check-plan']) return checkBriefingPlan(invocation, config, caller);
  const { context, task } = briefingContext(config, invocation, mode, caller);
  const render = (alerts: sensors.BriefingAlert[]) => {
    context.sensorAlerts = alerts;
    const source = prettyJson(context) + '\n';
    const rules = briefingRules(config, values.role!, values.project!, explicitConfig, caller);
    if (values['dry-run']) return renderBriefingPlan(invocation, config, source, task, rules, caller);
    if (mode.section) return write(renderBriefingSection(source, mode.section, rules, startupReportHint(config, values.config!, values.role!, values.issue)));
    if (values.format !== 'json' && context.configuration) write(context.configuration.text);
    write(values.format === 'json' ? source : cliOutput.renderBriefing(source, rules));
  };
  const output = () => mode.complete || mode.section === 'sensorAlerts'
    ? sensors.withBriefingSensorAlerts(config, values.project!, values.role!, values.config!, render) : render([]);
  if (caller.backend === 't3' && context.launch.length && (mode.section === 'launch' || mode.complete)) {
    return observeT3LaunchProfiles(config, context.launch, caller.sessionId).then(launch => {
      context.launch = launch;
      return output();
    });
  }
  return output();

}

function briefingCheckout(identity: Parameters<typeof taskCheckout>[0]): string {
  try {
    const { record } = taskCheckout(identity);
    if (record && !record.plan) return `Your bound worktree is ${record.path}; never edit the primary checkout.`;
  } catch { /* Unavailable local binding keeps the neutral worktree instruction. */ }
  return 'Run from your worktree; never edit the primary checkout.';
}

function briefingContext(config: FactoryConfig, { values, explicitConfig }: CliContext, mode: ReturnType<typeof briefingMode>, caller: Caller) {
  const task = values.issue && mode.live
    ? taskStatus.projectTaskStatus(githubContext.githubCommandContext(values as Record<string, string | undefined>, false).settings, Number(values.issue)) : undefined;
  const assignment = task && [task.assignment, ...task.decisionAssignments].find(item => item?.active && item.role === values.role);
  const context = readStartupBriefing(startupContext(config, values.role!, values.project!, explicitConfig, assignment?.owner, mode.complete, caller));
  if (values.issue) {
    context.nextCommand = context.nextCommand.replace('<approved-GitHub-task>', values.issue);
    context.next = context.next.replaceAll('<approved-GitHub-task>', values.issue);
  }
  context.configuration = configurationContext(config, values.project!, values.config!, values.role!);
  if (assignment && 'checkout' in context.validation && context.validation.checkout) {
    context.validation.checkout = briefingCheckout({ repository: config.githubReadiness!.repository, issue: Number(values.issue), assignmentId: assignment.id, role: assignment.role, sessionId: assignment.sessionId });
  }
  if ((mode.complete || mode.section === 'board') && config.roles[values.role!].permissions.includes('task.assign') && config.githubReadiness) {
    context.board = advisedBoard(config, values.project!);
  }
  if (task) context.adrs = adrOwner.matchedAdrs(config, task.labels);
  return { context, task };
}
