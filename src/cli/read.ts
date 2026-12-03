import { configCommandFlag } from '../config/source.js';
import { quote } from '../onboarding/process.js';
import { activeManagementConfig } from '../runtime/active-management-policy.js';
import { prettyJson } from '../output/json.js';
import { briefingMode, startupDecision } from '../bootstrap/briefing-mode.js';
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
  const result = commands.commandHelp(config, values.role, name!, values.project, values.config);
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
  if (positionals.length !== 1 || values.session !== undefined) throw new VerbRefusal('briefing accepts only --config and --role; task context is optional separate input');
  validateBriefingPlan(values);
  const mode = briefingMode(values);
  const rawConfig = mode.live ? loadConfig(values.config) : readTrackedConfig(values.config);
  const { config, revision, above } = activeManagementConfig(rawConfig, values.config, process.env.I247_POLICY_REVISION, true);
  if (values['check-plan']) return checkBriefingPlan(invocation, config);
  const { context, task } = briefingContext(config, invocation, mode);
  const render = (alerts: sensors.BriefingAlert[]) => {
    context.sensorAlerts = alerts;
    const workflow = workflowBriefingTask(config, task);
    const scoped = workflow ? { ...context, workflowTask: workflow } : context;
    const source = prettyJson(revision === null ? scoped : { ...scoped, policyRevision: revision, hostLoadAbove: above }) + '\n';
    const rules = briefingRules(config, values.role!, values.project!, explicitConfig, startupDecision(mode.section));
    if (values['dry-run']) return renderBriefingPlan(invocation, config, source, task, rules);
    const policyLine = revision === null ? '' : `T3 policy revision ${revision}. Host-load load5 above ${above}.\n`;
    const taskLine = workflowBriefingLine(workflow);
    if (mode.section) {
      const discovery = commandDiscovery(values.config, values.role!, values.issue);
      return write(renderBriefingSection(source, mode.section, rules, discovery) + (mode.section === 'all' ? policyLine + taskLine : ''));
    }
    if (values.format !== 'json' && context.configuration) write(context.configuration.text);
    write(values.format === 'json' ? source : cliOutput.renderBriefing(source, rules) + policyLine + taskLine);
  };
  return mode.complete || mode.section === 'sensorAlerts'
    ? sensors.withBriefingSensorAlerts(config, values.project, values.role, values.config, render) : render([]);

}

function briefingCheckout(identity: Parameters<typeof taskCheckout>[0]): string {
  try {
    const { record } = taskCheckout(identity);
    if (record && !record.plan) return `Your bound worktree is ${record.path}; never edit the primary checkout.`;
  } catch { /* Unavailable local binding keeps the neutral worktree instruction. */ }
  return 'Run from your worktree; never edit the primary checkout.';
}

function briefingTask(config: FactoryConfig, values: CliContext['values']) {
  if (!values.issue) return undefined;
  const { settings } = githubContext.githubCommandContext(values as Record<string, string | undefined>, false);
  return taskStatus.projectTaskStatus(settings, Number(values.issue), undefined, false,
    config.workflow?.management ? { factory: config, path: values.config! } : undefined);
}

function workflowBriefingTask(config: FactoryConfig, task: ReturnType<typeof briefingTask>) {
  if (!task?.workflowAssignment || !config.workflow?.management) return undefined;
  return { issue: task.issue, assignment: task.workflowAssignment, owner: task.owner, candidate: task.candidate,
    pr: task.candidatePr, criteria: task.criteria, decisions: task.decisions, ci: task.workflowCandidate?.ci };
}

function workflowBriefingLine(task: ReturnType<typeof workflowBriefingTask>) {
  if (!task) return '';
  const decisions = task.decisions.map(row => `${row.purpose}: ${row.decision?.verdict ?? 'unknown'}`).join(' · ');
  return `Workflow issue #${task.issue} · ${task.assignment.run} · candidate ${task.candidate ?? 'unregistered'}
${decisions}
`;
}

function briefingContext(config: FactoryConfig, { values, explicitConfig }: CliContext, mode: ReturnType<typeof briefingMode>) {
  const task = mode.live ? briefingTask(config, values) : undefined;
  const assignment = task && [task.assignment, ...task.decisionAssignments].find(item => item?.active && item.role === values.role);
  const context = readStartupBriefing(startupContext(config, values.role!, values.project!, explicitConfig, assignment?.owner, mode.complete, startupDecision(mode.section)));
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

function commandDiscovery(config: string | undefined, role: string, issue?: string) {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  return [
    issue ? "Find commands for your role and this issue's current stage:" : 'Find commands available to your role:',
    `${launcher ? quote(launcher) : 'i247'} help${configCommandFlag(config, 'as-selected')} --role ${role}${issue ? ` --issue ${issue}` : ''}`,
    '',
    'After choosing a command, use i247 <verb> --help for its arguments or i247 <verb> --schema for its input and output contract.',
  ];
}
