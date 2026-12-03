import { VerbRefusal } from '../model/verb-refusal.js';
import { startupSections } from './startup-sections.js';
import { readStartupBriefing } from './bootstrap.js';

type Startup = ReturnType<typeof readStartupBriefing>;
type Section = { title: string; purpose: string; lines: readonly string[] };

function fieldLines(fields: Record<string, string | null | undefined>) {
  return Object.entries(fields).flatMap(([label, value]) => value ? [`- ${label}: ${value}`] : []);
}

function readingContext(status: Startup): Section {
  return {
    title: startupSections.context,
    purpose: 'Locate the instructions that apply to this session. The shared entry and role-specific pointers apply when configured.',
    lines: [
      ...fieldLines({ 'Project root': status.project.root, ...status.project.context }),
      ...status.roleContext.map(({ path, section, why }) => `- ${path}${section ? ` § ${section}` : ''} — ${why}`),
      '- For ADRs matched to an issue, run briefing with that --issue and --section adrs.',
    ],
  };
}

function roleRules(status: Startup, workingRules: readonly string[]): Section {
  const { replies, agents, artifacts } = status.communicationLanguages;
  return {
    title: startupSections.rules,
    purpose: 'Use only the configured authority and follow the applicable project rules.',
    lines: [
      ...fieldLines({ Alias: status.alias, Authority: status.authority, 'Contact with owner': status.humanContact,
        Communication: status.communication, 'Artifact language': status.artifactGuidance, 'Task admission': status.admission }),
      `- Communication languages: replies ${replies}; agents ${agents}; artifacts ${artifacts}.`,
      ...status.operatingRules.map(rule => `- ${rule.id} [${rule.state}]: ${rule.text}`),
      ...supervisionLines(status),
      `- ${status.communicationWorkaround}`,
      ...new Set([...workingRules, ...status.policies, ...status.communicationRules.map(rule => rule.text)].map(text => `- ${text}`)),
    ],
  };
}

function workflowRoute(status: Startup): Section {
  return {
    title: startupSections.route,
    purpose: 'Identify the configured stages, owners and prerequisites. Use task-status for the current state of an assigned issue.',
    lines: [status.decisionSequence, ...fieldLines({ Scheduling: status.scheduling, 'Thread ownership': status.threadTitles, Handover: status.handover }),
      ...fieldLines({ 'Task template': status.taskTemplate, 'Task creation': status.taskCreation })],
  };
}

function supervisionLines({ supervision }: Startup): readonly string[] {
  if (!supervision) return [];
  return [
    ...fieldLines({ 'Supervision duties': supervision.duties, 'Supervision limits': supervision.limits, ...supervision.control }),
    '- For supervision checklists and handoff procedures, use --section supervision.',
  ];
}

function decisionSection(status: Startup, independent: boolean): Section[] {
  if (!independent) return [];
  return [{
    title: startupSections.decision,
    purpose: 'Apply the decision contract for your configured review or acceptance stage.',
    lines: status.decisionGuidance!.map(text => `- ${text}`),
  }];
}

function renderSection({ title, purpose, lines }: Section) {
  return [`## ${title}`, purpose, ...lines].join('\n');
}

export function renderStartupBriefing(source: string, workingRules: readonly string[], independent: boolean, commands: readonly string[], title?: string) {
  const status = readStartupBriefing(source);
  const sections: Section[] = [
    readingContext(status), roleRules(status, workingRules), workflowRoute(status), ...decisionSection(status, independent),
    {
      title: startupSections.checks,
      purpose: 'Use the commands and checks for this role. Wait for the assigned workflow instruction before acting.',
      lines: [...commands, ...fieldLines(status.validation), ...fieldLines(status.prReadiness ?? {}),
        ...fieldLines({ Cleanup: status.cleanup }),
        ...fieldLines({ 'Command and input formats': status.inputModes, 'Trusted command': status.runtime, 'Next action': status.nextCommand })],
    },
  ];
  if (title !== undefined) {
    const section = sections.find(section => section.title === title);
    if (!section) throw new VerbRefusal(`Unknown startup briefing section: ${title}`);
    return renderSection(section) + '\n';
  }
  return [
    `Startup briefing · ${status.role} · ${status.project.id}`,
    'Read all of the following required sections.',
    ...sections.map(renderSection),
  ].join('\n\n') + '\n';
}
