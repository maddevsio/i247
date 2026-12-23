import { CronExpressionParser } from 'cron-parser';
import { orcaIntervalCron, type PortableDeclaration } from '../../config/schedule-config.js';

export function orcaScheduleTiming(timing: PortableDeclaration['timing']) {
  if (timing.kind !== 'interval') return { expression: timing.expression, timezone: timing.timezone };
  const expression = orcaIntervalCron(timing.intervalSeconds);
  if (expression) return { expression, timezone: 'UTC' };
}

export function orcaTimingArgs({ expression, timezone }: NonNullable<ReturnType<typeof orcaScheduleTiming>>) {
  return ['--trigger', expression, '--timezone', timezone];
}

export function matchesOrcaTiming(observed: { rrule: string; timezone: string },
  { expression, timezone }: NonNullable<ReturnType<typeof orcaScheduleTiming>>) {
  // Orca v1.4.318 canonicalizes ASCII RRULE keywords and values before storing the rule.
  const stored = expression.includes('=') ? expression.replace(/[a-z]+/g, word => word.toUpperCase()) : expression;
  return observed.rrule === stored && observed.timezone === timezone;
}

const recurrenceFields = {
  HOURLY: new Set(['BYMINUTE']),
  DAILY: new Set(['BYHOUR', 'BYMINUTE']),
  WEEKLY: new Set(['BYDAY', 'BYHOUR', 'BYMINUTE']),
};
const weekdayLength = 2;
const weekday = /^(?:SU|MO|TU|WE|TH|FR|SA)(?:,(?:SU|MO|TU|WE|TH|FR|SA))*$/;
const recurrenceLimit = { BYHOUR: 24, BYMINUTE: 60 };

function recurrenceFieldRuns(key: string, value: string, requested: ReadonlySet<string>) {
  if (key === 'INTERVAL') return value === '1';
  if (key === 'BYSECOND') return value === '0';
  if (key === 'WKST') return value.length === weekdayLength && weekday.test(value);
  if (!requested.has(key)) return false;
  if (key === 'BYDAY') return weekday.test(value);
  return /^\d+$/.test(value) && Number(value) < recurrenceLimit[key as keyof typeof recurrenceLimit];
}

function unverifiedRecurrence(expression: string) {
  const entries = new Map<string, string>();
  for (const part of expression.trim().toUpperCase().split(';').filter(Boolean)) {
    const [key, value, extra] = part.split('=');
    if (!key || !value || extra !== undefined || entries.has(key)) return part;
    entries.set(key, value);
  }
  const frequency = entries.get('FREQ');
  if (frequency !== 'HOURLY' && frequency !== 'DAILY' && frequency !== 'WEEKLY') return 'FREQ';
  entries.delete('FREQ');
  const field = [...entries].find(([key, value]) => !recurrenceFieldRuns(key, value, recurrenceFields[frequency]));
  if (field) return field.join('=');
  if (frequency === 'WEEKLY' && !entries.has('BYDAY')) return 'BYDAY';
}

// Legacy storage accepts non-decimal operands and oversized steps that new Orca input refuses.
const cronDomains = Object.values({ minute: 60, hour: 24, dayOfMonth: 31, month: 12, dayOfWeek: 7 });
const cronPart = /^(?:\*|[0-9]+|[A-Z]{3})(?:-(?:[0-9]+|[A-Z]{3}))?(?:\/([0-9]+))?$/i;
function unverifiedCron(expression: string) {
  const fields = expression.trim().split(/\s+/);
  const unsupported = fields.find((field, index) => field.split(',').some(part => {
    const match = cronPart.exec(part);
    if (!match) return true;
    return match[1] !== undefined && (Number(match[1]) < 1 || Number(match[1]) > cronDomains[index]);
  }));
  if (unsupported) return unsupported;
  const [, , monthDay, month, weekDay] = fields;
  // With a restricted weekday, Orca can match on that weekday even if no month day matches.
  if (!weekDay.split(',').some(term => term.split('/')[0] === '*')) return;
  if (!hasPossibleMonthDay(monthDay, month)) return `no calendar occurrence for ${expression}`;
}

function hasPossibleMonthDay(monthDay: string, month: string) {
  // Check Gregorian date feasibility without applying a different parser's weekday dialect or DST rules.
  try {
    return CronExpressionParser.parse(`0 0 ${monthDay} ${month} *`, { currentDate: '2000-01-01T00:00:00Z', tz: 'UTC' }).hasNext();
  } catch {
    return false;
  }
}

export function unverifiedOrcaRule(expression: string) {
  return expression.includes('=') ? unverifiedRecurrence(expression) : unverifiedCron(expression);
}
