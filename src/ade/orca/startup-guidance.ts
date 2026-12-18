import type { OrcaStartupReport } from './startup.js';

export function renderOrcaReport(report: OrcaStartupReport) {
  const delegates = report.delegates.map(row =>
    `${row.role}: task-scoped role under ${row.parent}; profile ${JSON.stringify(row.profile)}. ${row.next}
`).join('');
  const roles = report.roles.map(row => [
    `${row.role}: standalone ${row.backend}; action: ${row.action}; profile ${JSON.stringify(row.profile)}; schedule owner ${row.scheduleOwner}`,
    `chat: ${row.session?.sessionId ?? 'unobserved'}; workspace: ${row.workspaceId ?? 'unobserved'}; binding: ${row.binding}; briefing: ${row.briefing}; counterparts: ${row.counterparts}`,
    row.recordedSession && `recorded session: ${row.recordedSession.backend} ${row.recordedSession.sessionId}`,
    row.automationId && `automation: ${row.automationId}; tick delivery: ${JSON.stringify(row.runs)}`,
    row.next, row.prompt && `prompt:\n${row.prompt}`, row.recurring && `recurring prompt:\n${row.recurring}`,
  ].filter(Boolean).join('\n')).join('\n');
  const example = report.example ? `plan example: ${JSON.stringify(report.example)}\nperiodic role template: ${JSON.stringify(report.periodicTemplate)}\n` : '';
  return `installation: ${report.installation}\nlauncher: ${report.launcher}\ncaller observation: ${JSON.stringify(report.caller)}\nentrypoint: ${report.entrypoint}\ndeclared schedule owners: ${JSON.stringify(report.schedules)}\n${roles}\n${delegates}${report.settings}\n${example}recheck: ${report.retry}\n`;
}

export function orcaDiagnostics(selector: string) {
  return { step: 'ade', checked: 'Orca native chat and local runtime are verified. Inspect the current installation before requesting a launch.',
    next: `i247 state status ${selector}` };
}

export const orcaRuntimeReady = 'Local Orca runtime is ready.';
