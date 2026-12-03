import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { loadConfig } from '../config/config-file.js';
import type { FactoryConfig } from '../config/config.js';
import { configCommandFlag } from '../config/config-source.js';
import { requireSessionPlacement, resolveBinding } from '../config/state/bindings.js';
import { githubCommandContext } from '../cli/github-cli-context.js';
import type { CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import * as taskStatus from '../task/task-status.js';
import { startupInputs } from './bootstrap-project.js';
import { startupSections } from './render-briefing-startup.js';

const reportSchema = z.strictObject({
  sectionsRead: z.array(z.string()),
  assignmentId: z.string().min(1).optional(),
});

export function startupReportHint(config: FactoryConfig, path: string, role: string, issue?: string) {
  if (!config.startupReport) return undefined;
  return [
    'To check an optional report, write JSON with sectionsRead (the headings you read) and assignmentId when assigned. Run',
    `i247 briefing${configCommandFlag(path)} --role ${role} --session <actual-thread-id>${issue ? ` --issue ${issue}` : ''} --check-startup <report.json>`,
  ].join('\n');
}

function loadReport(path: string) {
  try { return reportSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch { throw new VerbRefusal('Startup report requires readable JSON with sectionsRead and optional assignmentId'); }
}

function verifiedAssignment(values: CliContext['values'], role: string, session: string) {
  if (!values.issue) return undefined;
  const { settings } = githubCommandContext(values as Record<string, string | undefined>, false);
  const task = taskStatus.projectTaskStatus(settings, Number(values.issue));
  const active = [task.assignment, ...task.decisionAssignments].filter(item => item?.active && item.role === role);
  const assignment = active.find(item => item?.sessionId === session);
  if (active.length && !assignment) throw new VerbRefusal('Startup report session does not own a current assignment for this role and issue');
  return assignment?.id;
}

function verifyPlacement(config: FactoryConfig, role: string, session: string, issue?: string) {
  if (config.topology.actors[role].placement === 'delegate') {
    requireSessionPlacement(config, { role, sessionId: session }, issue);
    return;
  }
  const binding = resolveBinding(config, role);
  if (binding.mismatch || binding.registered?.status !== 'registered' || binding.registered.threadId !== session) {
    throw new VerbRefusal('Startup report requires the current registered role session');
  }
}

export function checkStartupReport({ values, output }: CliContext, positionals: number) {
  const { config: path, project, role, session, issue } = values;
  if (positionals !== 1 || !session || values.section || values['dry-run'] || values['check-plan']) {
    throw new VerbRefusal('briefing --check-startup requires --session and cannot be combined with --section, --dry-run or --check-plan');
  }
  const config = loadConfig(path!);
  if (!config.startupReport) throw new VerbRefusal('Startup report checking requires startupReport: true');
  const { decision } = startupInputs(config, role!, project!, path);
  const { sectionsRead, assignmentId } = loadReport(values['check-startup']!);
  const { context, rules, route, decision: decisionTitle, checks } = startupSections;
  const required = decision ? [context, rules, route, decisionTitle, checks] : [context, rules, route, checks];
  const missing = required.filter(section => !sectionsRead.includes(section));
  if (missing.length) throw new VerbRefusal(`Missing required briefing sections: ${missing.join(', ')}`);
  verifyPlacement(config, role!, session, issue);
  const assignment = verifiedAssignment(values, role!, session);
  if (assignment !== assignmentId || (config.topology.actors[role!].placement === 'delegate' && !assignment)) {
    throw new VerbRefusal('Startup report assignmentId must match the current assignment');
  }
  output({ role, session, issue: issue ?? null, assignmentId: assignment ?? null, sectionsRead },
    () => `Startup report checked for ${role} in the registered session.\n`);
}
