export function startupDecision(section?: string) {
  if (section === 'startup-review') return 'review';
  if (section === 'startup-acceptance') return 'acceptance';
  return undefined;
}

/** Only explicitly requested observations may leave the local startup path. */
export function briefingMode(values: { section?: string; format?: string; 'dry-run'?: boolean; 'check-plan'?: string }) {
  const section = values.section;
  const complete = (!section && values.format === 'json') || section === 'all' || Boolean(values['dry-run']);
  const live = complete || ['board', 'sensorAlerts', 'adrs'].includes(section ?? '') || Boolean(values['check-plan']);
  return { section, complete, live };
}

/** Shared at CLI boundaries so static startup cannot trigger incidental observers. */
export function localBriefing(command: string, values: Parameters<typeof briefingMode>[0]) {
  return command === 'briefing' && !briefingMode(values).live;
}
