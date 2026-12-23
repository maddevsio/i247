import { CronExpressionParser } from 'cron-parser';
import rrule from 'rrule';
import type { CalendarTiming } from '../../config/schedule-config.js';
import { minutesPerHour } from '../../model/time-units.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

const daysPerWeek = 7;
const hoursPerDay = 24;
const clockFieldWidth = 2;
export const everyWeekday = Array.from({ length: daysPerWeek }, (_, day) => day);

export const calendarSubset = 'T3 supports a subset of calendar rules: one fixed local time on selected weekdays in the scheduler time zone';

function incompatible(detail: string): never {
  throw new VerbRefusal(`${calendarSubset}. ${detail}`);
}

function cronFields(expression: string) {
  if (!/^\d{1,2}\s+\d{1,2}\s+\*\s+\*\s+(?:\*|[0-7,-]+)$/.test(expression.trim())) {
    incompatible('Cron requires a single minute and hour, unrestricted day of month and month, and plain weekdays.');
  }
  try {
    const { fields } = CronExpressionParser.parse(expression);
    return { hour: fields.hour.values[0], minute: fields.minute.values[0], weekdays: fields.dayOfWeek.values.map(day => Number(day) % daysPerWeek) };
  } catch (error) {
    return incompatible(`Invalid cron rule: ${(error as Error).message}`);
  }
}

const supportedFields = new Set(['FREQ', 'BYDAY', 'BYHOUR', 'BYMINUTE']);

function recurrenceOptions(expression: string) {
  const fields = expression.replace(/^RRULE:/, '').split(';').map(field => field.split('='));
  const seen = new Map<string, string>();
  for (const [name, value, extra] of fields) {
    if (!supportedFields.has(name) || !value || extra !== undefined || seen.has(name)) {
      incompatible(`Unsupported or repeated RRULE field: ${name}.`);
    }
    seen.set(name, value);
  }
  return seen;
}

function recurrenceFields(expression: string) {
  const options = recurrenceOptions(expression);
  const frequency = options.get('FREQ');
  const days = options.get('BYDAY');
  if ((frequency !== 'DAILY' && frequency !== 'WEEKLY') || !/^\d{1,2}$/.test(options.get('BYHOUR') ?? '') ||
    !/^\d{1,2}$/.test(options.get('BYMINUTE') ?? '') || (frequency === 'WEEKLY' && !days)) {
    incompatible('RRULE requires DAILY or WEEKLY, one BYHOUR and BYMINUTE, and explicit BYDAY for WEEKLY.');
  }
  if (days && !/^(?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:MO|TU|WE|TH|FR|SA|SU))*$/.test(days)) {
    incompatible('RRULE BYDAY must use unqualified weekdays.');
  }
  const rule = new rrule.RRule(rrule.RRule.parseString(expression));
  const { byhour: [hour], byminute: [minute], byweekday } = rule.options;
  if (hour >= hoursPerDay || minute >= minutesPerHour) incompatible('RRULE BYHOUR or BYMINUTE is outside the wall-clock range.');
  return { hour, minute, weekdays: byweekday?.map(day => (day + 1) % daysPerWeek) ?? everyWeekday };
}

export function t3CalendarSchedule(timing: CalendarTiming, schedulerZone: string) {
  const canonicalZone = (timeZone: string) => new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  try {
    if (canonicalZone(timing.timezone) !== canonicalZone(schedulerZone)) {
      incompatible(`Requested time zone ${timing.timezone} differs from scheduler time zone ${schedulerZone}.`);
    }
  } catch (error) {
    if (error instanceof RangeError) incompatible(`Unrecognized scheduler time zone ${schedulerZone}.`);
    throw error;
  }
  const { hour, minute, weekdays } = timing.kind === 'cron' ? cronFields(timing.expression) : recurrenceFields(timing.expression);
  return { type: 'fixed_time' as const, timeOfDay: [hour, minute].map(value => String(value).padStart(clockFieldWidth, '0')).join(':'),
    weekdays: [...new Set(weekdays)].sort((left, right) => left - right) };
}
