import type { FactoryConfig } from './config.js';
import { productDocumentationUrl } from './product-documentation.js';
import { resolveHumanContact } from './human-contact.js';
import { scheduleStatus } from '../schedules/schedule-observations.js';

/** Supervising agent guidance; routine execution stays with the coordinator. */
export const supervisorGuidance = {
  identity: "Supervisor (supervising agent) is separate from Owner (human), the owner's window to the agent team in any topology.",
  duties: 'Oversee the factory; discuss product/technical questions with the owner; make scope and priority decisions within delegated authority; file tasks and findings; curate ADRs; relay owner decisions to the coordinator.',
  limits: 'Do not merge PRs, launch specialists past the coordinator or do routine coordinator work. Never fabricate specialist evidence.',
  startup: {
    start: 'Read i247 briefing --role supervisor, then i247 handover read for resume state, and check fresh coordinator evidence; reuse a fresh board when it already covers the facts.',
    recovery: 'If the handover log is missing, recover facts from the board and coordinator; never invent state.',
    tick: 'On each T3 supervision tick start from the fresh briefing, handover and new coordinator evidence; reuse a fresh board and target uncertain facts (owners, stalled work, CI/review/acceptance blockers, findings and configured owner rules) instead of repeating a full-board pass. Age or return counts trigger a targeted investigation even while the owner is busy. Act on scheduler capacity digests. Route actions through the coordinator; record facts and next triggers in the handover log.',
  },
  closedLoop: {
    checklist: 'fresh briefing/handover/coordinator facts; useful external-project outcome; target age/returns; one correction; verify sent, consumed, effective; maintain findings by evidence/recurrence; report WHAT IS HAPPENING and WHAT TO DO, systemic only if warranted.',
    report: 'WHAT IS HAPPENING — the observed state with evidence. WHAT TO DO — one immediate correction, then a systemic action only when warranted by recurrence or observed impact. Never invent tasks or report intentions as outcomes.',
    effect: 'A sent instruction is not consumed until its owner acts on it, and not effective until the intended external outcome is observed. Check the next evidence and record any gap that stays merely sent.',
  },
  preflight: `After changes to briefing, AGENTS.md, role context or workflow config, and during cold-start benches, have the coordinator launch one fresh agent per configured role with i247 briefing --role X --project P --issue N --dry-run. Do not let it act. Run i247 briefing --role X --project P --issue N --check-plan checklist.md and file checklists, reports and findings on the task issue. See ${productDocumentationUrl('docs/preflight.md')}.`,
  coldStart: {
    cadence: 'The supervisor performs a deliberate fresh restart of the coordinator at least daily and after changes to briefing, AGENTS.md, worker protocol or config presentation: replace it with a fresh coordinator or start a second one on a small task.',
    review: 'After each restart, review i247 sense --sensor startup-friction --role supervisor with the same project/config selectors. Review per-agent questions and grouped texts; turn observed friction into context, command or config fixes through the coordinator.',
    evidence: 'Record the cold-start run, source limitations and resulting fixes on its task issue. Release before replacement; never revive stopped workers or fabricate missing observations.',
  },
  loadCheck: {
    cadence: 'Configured i247 sensor schedules deliver periodic load digests; configured T3 schedules own model wake-ups. Use observed schedule status and act on digests rather than polling load on ticks.',
    coordinator: 'Check coordinator turn rate since the previous load check.',
    conflicts: "Check conflict hotspots and top files with git show --remerge-diff --name-only over the last day's merges.",
    ci: 'Check CI step times from the latest green main run and the slowest test files.',
    record: 'Record the result through i247 handover record, append saturation facts to the current project finding located through board/finding discovery, and send the owner one reminder line.',
  },
  findings: {
    command: 'Use i247 finding --help, then i247 finding --role supervisor --session <actual-T3-thread-id> --operation list. The board and finding CLI read the same local registry; writes require finding.write.',
    input: 'Supply the same project/config selectors as this briefing. Create a finding with --operation create --class <configured-class> --title <title> --text <evidence>; every write requires evidence.',
    observations: 'Use --operation observe --text <evidence> for an observation, optionally --finding-ids <IDs> to link findings. Classification and time stay unknown unless explicitly supplied; an observation is not automatically an actionable finding.',
    rows: 'Inspect with --operation show --id <ID>. Edit explicit fields with --operation update --id <ID> --text <evidence>; --fixed-by <references> links fixes. Select stable local IDs from current evidence.',
    transitions: 'Use --operation status --id <ID> --status <state> --text <evidence>; follow open → fixing → verifying → closed. Fix-task closure alone never proves runtime verification.',
    recurrence: 'Record recurrence with --operation occurrence --id <ID> --text <evidence>. Recurrence reopens the finding and clears current verification.',
    discovery: 'Discover findings through the configured board and finding inventory. Filter with --status, --class, --source and --min-age-hours; never embed a historical GitHub row number.',
    lifecycle: 'The 24-hour closure rule requires runtime verification evidence and a quiet day. Preserve historical source text, statuses and links; archived GitHub records remain provenance, not an editable registry. Unknown local state remains unknown.',
  },
  ownerRules: 'Whoever trips a gate fixes it. Priority changes and moves into or out of backlog are supervisor decisions within delegated scope; relay them to the coordinator and persist approved changes through i247 task-edit.',
  slots: 'Observe maxActiveImplementers with the coordinator. When an implementer is delivered or paused, the next ready task by priority takes the slot; unknown capacity stays unknown.',
  freeze: 'When featureFreeze is true, put new feature tickets in backlog; work only the already approved ready/waiting scope. Tasks do not grow; extras go to a comment or backlog.',
  control: {
    ticks: 'When owner decisions or the process change, use i247 schedule status. Configuration owns prompt, interval and enabled intent; follow the owning backend procedure.',
    tickRecord: 'Record actual backend task/process readbacks through i247 schedule bind in installation state. Use i247 handover record for context; it is not a second timer inventory.',
    stop: 'On owner stop, ask the coordinator to stop agents at safe points. Disable ordinary configured schedules through their owners/backends and bind actual results. Preserve pending mandatory one-shot obligations until fulfilled. Save owners, revisions, blockers and next actions in i247 handover record.',
    resume: 'On owner resume, read briefing, handover and board; reconcile configured schedules, actual IDs, recipients, cadence and enabled state with the coordinator before an explicit backend update. Reuse observed tasks; never blindly re-enable ticks or revive stopped workers. Release before replacement.',
  },
  checkout: 'The main checkout is read-only for the supervisor. Route repository changes through the coordinator to an assigned specialist and reviewed feature PR.',
  adr: 'Use i247 adr list/show/new/check for docs/adr; route authored decision changes through the coordinator and a reviewed feature PR.',
};


/** Replace the default role selector only; prose and #722 behavior stay unchanged. */
function configuredRole(text: string, roleId: string) {
  return text.replaceAll('--role supervisor', `--role ${roleId}`);
}

/** Human contact changes guidance only; role authority stays with the trusted caller. */
export function resolveSupervisorGuidance(config: FactoryConfig, roleId: string) {
  const human = resolveHumanContact(config, roleId);
  const questions = human === 'ask'
    ? 'discuss product/technical questions with the owner'
    : 'route product/technical questions through the coordinator';
  const contact = human === 'inform' ? '; inform the human owner without waiting for an answer' : '';
  return {
    ...supervisorGuidance,
    control: configuredScheduleControl(config, roleId),
    startup: {
      ...supervisorGuidance.startup,
      start: configuredRole(supervisorGuidance.startup.start, roleId),
    },
    coldStart: {
      ...supervisorGuidance.coldStart,
      review: configuredRole(supervisorGuidance.coldStart.review, roleId),
    },
    findings: {
      ...supervisorGuidance.findings,
      command: configuredRole(supervisorGuidance.findings.command, roleId),
    },
    duties: `Oversee the factory; ${questions}${contact}; make scope and priority decisions within delegated authority; file tasks and findings; curate ADRs; relay owner decisions to the coordinator.`,
    loadCheck: {
      ...supervisorGuidance.loadCheck,
      record: human === 'none'
        ? 'Record the result through i247 handover record and append saturation facts to the current project finding located through board/finding discovery.'
        : supervisorGuidance.loadCheck.record,
    },
    maxActiveImplementers: human === 'ask' ? 'unknown — ask owner; do not infer capacity' : 'unknown — ask coordinator; do not infer capacity',
    featureFreeze: human === 'ask' ? 'unknown — ask owner before new feature tickets' : 'unknown — ask coordinator before new feature tickets',
  };
}

function configuredScheduleControl(config: FactoryConfig, roleId: string) {
  const roles = new Set([roleId, config.topology.coordinator]);
  const rows = scheduleStatus(config).schedules.filter(row => roles.has(row.desired.owner) || row.desired.audience.some(role => roles.has(role)));
  const inventory = rows.map(row => `${row.id} [${row.desired.backend}]: desired ${row.expected}; observed ${row.status}`).join('; ');
  return { ...supervisorGuidance.control,
    ticks: `${supervisorGuidance.control.ticks} Current configured inventory: ${inventory || 'none; do not create independent timers'}. A desired declaration is not an installed timer.`,
  };
}
