import { startupDecision } from './briefing-mode.js';
import { renderStartupBriefing } from './render-briefing-startup.js';
import { prettyJson } from '../output/json.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { renderSensorAlerts } from '../sensors/sensor-alerts.js';
import { readStartupBriefing } from './bootstrap.js';
import { renderBoard } from '../board/render-board.js';
import { facts, text } from '../output/text.js';
export function renderBriefingDetails(source: string): string {
  const status = readStartupBriefing(source);
  const alerts = renderSensorAlerts(status.sensorAlerts ?? []);
  const context = Object.fromEntries(Object.entries(status.project.context).map(([key, path]) => [key, describeContextPath(key, path)]));
  const roleContext = status.roleContext.map((entry: { path: string; section?: string; why: string }) => `${entry.path}${entry.section ? ' § ' + entry.section : ''} — ${entry.why}`);
  const adrs = (status.adrs ?? []).map((adr: { id: string; title: string }) => `ADR ${adr.id} — ${adr.title}`);
  const communication: string[] = [`Alias: ${status.alias}.`, ...status.communicationRules.map((rule: { text: string }) => rule.text)];
  const languages = `Communication languages: replies ${status.communicationLanguages.replies}; agents ${status.communicationLanguages.agents}; artifacts ${status.communicationLanguages.artifacts}.`;
  const policy = Object.entries(status.policy).map(([key, value]) => `policy.${key}: ${value}`);
  const policies = [...status.policies.map((value: string) => `policies: ${value}`), ...Object.entries(status.coordinationPolicy ?? {}).flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map(entry => `coordinationPolicy.${key}: ${entry}`))];
  const rules = status.operatingRules.map((r: { id: string; state: string; text: string; guidance: string }) => `${r.id} [${r.state}] (${r.guidance}): ${r.text}`);
  const scheduling = [status.scheduleLoopHint, status.scheduling].filter(Boolean).join('\n');
  if (status.decisionGuidance) return [`briefing · ${status.role} · ${status.project.id} · language: ${status.project.language}. ${status.artifactGuidance} Trusted command: ${status.runtime}; ${facts({ context, role_context: roleContext, workflow_entry: status.workflowEntry, human_contact: status.humanContact }).join('; ')}; ${status.decisionSequence}; ${status.inputModes}; ${scheduling}`, ...adrs, ...rules, ...policy, ...policies, ...alerts.split('\n').filter(Boolean), ...status.decisionGuidance.map((line: string, index: number) => index === 0 ? `${line} ${status.communication} ${[languages, ...communication, status.communicationWorkaround].join(' ')}` : line), status.commands.map((c: { command: string; inputs: string }) => `${c.command} ${c.inputs}`).join('; ')].join('\n') + `; ${status.cleanup}\n`;
  return text(`briefing · ${status.role} · ${status.project.id}`, {
    adrs, runtime: status.runtime, thread_titles: status.threadTitles, handover: status.handover, root: status.project.root, language: status.project.language, artifacts: status.artifactGuidance, taskTemplate: status.taskTemplate, taskCreation: status.taskCreation, context, role_context: roleContext, authority: status.authority, admission: status.admission,
    workflow_entry: status.workflowEntry, human_contact: status.humanContact,
    communication_languages: languages,
    policy: status.policy, operating_rules: rules, communication: status.communication, validation: status.validation,
    scheduling, input_modes: status.inputModes, launch: status.launch, supervision: status.supervision,
    commands: status.commands.map((c: { command: string; inputs: string }) => `${c.command} ${c.inputs}`), cleanup: status.cleanup,
  }, status.next, [`decisionSequence: ${status.decisionSequence}`, ...policies, ...communication.map(rule => `communication_rules: ${rule}`), `communication_workaround: ${status.communicationWorkaround}`]) + alerts + (status.board ? renderBoard(status.board) : '');
}

function describeContextPath(key: string, path: string): string {
  if (key === 'entry') return `${path} (read first)`;
  if (key === 'directory') return `${path} (further context on demand)`;
  return path;
}

export { renderBriefing } from './render-briefing-compact.js';

export function renderBriefingSection(source: string, section: string, workingRules: readonly string[] = [], commands: readonly string[] = []): string {
  const independent = startupDecision(section) !== undefined;
  const delimiter = section.indexOf(':');
  const group = delimiter < 0 ? section : section.slice(0, delimiter);
  if (group === 'startup' || independent) {
    const title = delimiter < 0 ? undefined : section.slice(delimiter + 1);
    return renderStartupBriefing(source, workingRules, independent, commands, title);
  }
  if (section === 'all') return renderBriefingDetails(source);
  const context = JSON.parse(source) as Record<string, unknown>;
  if (!Object.hasOwn(context, section)) throw new VerbRefusal(`Unknown briefing section: ${section}`);
  return prettyJson(context[section]) + '\n';
}
