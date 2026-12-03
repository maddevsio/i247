import { throttleLines } from '../throttle/throttle-output.js';
import { renderSensorAlerts } from '../sensors/sensor-alerts.js';
import { readStartupBriefing } from './bootstrap.js';

const briefingLineByteLimit = 280;
const briefingByteBudget = 3_000;
const sensorAlertSummaryPartCount = 2;

/** Bound UTF-8 output as well as line length; oversized details remain addressable. */
export function renderBriefing(source: string, workingRules: string[] = []): string {
  const status = readStartupBriefing(source);
  const lines: string[] = [];
  let guidanceBytes = 0;
  const add = (key: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return;
    const line = `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`.replace(/[\r\n]+/g, ' ');
    const detail = `${key}: see --section ${key === 'rule' ? 'all' : key.split('.')[0]} (or --format json)`;
    const item = Buffer.byteLength(line) <= briefingLineByteLimit ? line : detail;
    const bytes = Buffer.byteLength(item) + 1;
    if (guidanceBytes + bytes >= briefingByteBudget) return;
    lines.push(item);
    guidanceBytes += bytes;
  };
  const sentences = (key: string, value: string) => {
    // Keep command paths, decimals and placeholders intact; split prose sentence boundaries.
    for (const sentence of value.split(/(?<=[.!?]) (?=[A-Z])/)) add(key, sentence);
  };
  add('briefing', `${status.role} · ${status.project.id} · language: ${status.project.language}`);
  add('identity', `Alias: ${status.alias}. Use --role ${status.role} --session <actual-T3-thread-id>; briefing grants no assignment.`);
  // Keep the next action before optional observations and context.
  const next = `next: ${status.nextCommand ?? status.next}`;
  lines.push(Buffer.byteLength(next) <= briefingLineByteLimit ? next : `next: see --section next for the configured task-status command.`);
  guidanceBytes += Buffer.byteLength(lines.at(-1)!) + 1;
  add('scheduleLoopHint', status.scheduleLoopHint);
  add('languages', status.communicationLanguages);
  workingRules.forEach(rule => add('rule', rule));
  add('communicationWorkaround', status.communicationWorkaround.split('. ')[0] + '.');
  if (status.decisionGuidance) status.decisionGuidance.forEach((rule: string) => sentences('decisionGuidance', rule));
  else add('decisionGuidance', 'No decision for this role in the configured workflow; follow task-status.');
  // Applicable rules are required reading and retain their exact wording outside the guidance budget.
  for (const rule of status.operatingRules) lines.push(`operatingRules: ${rule.id} [${rule.state}]: ${rule.text}`);
  sentences('scheduling', status.scheduling.split('. ')[0] + '.');
  add('scheduling', 'Configured schedule details: see --section scheduling (or --format json).');
  addSupervisionGuidance(add, status.supervision);
  for (const alert of status.sensorAlerts ?? []) add('sensorAlerts', renderSensorAlerts([alert]).split(' · ').slice(0, sensorAlertSummaryPartCount).join(' · '));
  for (const line of throttleLines(status.board?.throttling)) add('board', line);
  for (const adr of status.adrs ?? []) add('adrs', `${adr.id} — ${adr.title}`);
  for (const [key, value] of Object.entries(status.validation)) {
    if (value) sentences(`validation.${key}`, value as string);
  }
  sentences('communication', status.communication);
  add('runtime', status.runtime);
  add('artifacts', status.artifactGuidance);
  add('project', status.project.context);
  add('roleContext', status.roleContext.map((entry: { path: string; section?: string }) => entry.path + (entry.section ? ' § ' + entry.section : '')));
  for (const group of ['rules: validation, decisionGuidance, operatingRules, policies, communicationRules', 'workflow: decisionSequence, workflowEntry, coordinationPolicy, supervision', 'context: project, roleContext, adrs; tools: runtime, commands, inputModes, next, nextCommand', 'identity: alias, communication, communicationWorkaround, profile, launch']) lines.push(`sections: ${group}`);
  lines.push('details: briefing with the same selectors + --section <key>; --section startup for required startup sections; --section all for full text; --format json for complete context.');
  return lines.join('\n') + '\n';
}

type BriefingAdd = (key: string, value: unknown) => void;

/** Keep supervision pointers optional and out of the main renderer's branching. */
function addSupervisionGuidance(add: BriefingAdd, supervision: { closedLoop?: { checklist?: string }; findings?: { discovery?: string } } | null | undefined) {
  if (!supervision?.closedLoop) return;
  add('supervision.closedLoop', supervision.closedLoop.checklist);
  add('supervision.findings', supervision.findings?.discovery);
}
