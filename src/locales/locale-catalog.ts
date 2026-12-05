import { format } from 'node:util';
import { millisecondsPerSecond } from '../model/time-units.js';
import { defaultLocale, localeEntries, type LocaleEntry } from './locale-entries.js';
import { deliveryWasteBrief } from '../sensors/delivery-waste-brief.js';

type LocaleMessages = LocaleEntry['messages'];
type LocaleFormatters = LocaleEntry['formatters'];

function buildLocale({ messages, formatters, conflictDays }: LocaleEntry) {
  const { unknown, of, digest, conflicts, noBoard, host } = messages.common;
  const { quotaAdvice, quotaAdviceStyles, remedy, board, thread } = messages;
  return {
    quota: { ...messages.quota, unknown },
    capacity: { ...messages.capacity, missing: { ...messages.capacity.missing, unknown } },
    advice: {
      ...messages.advice,
      scheduler: `${messages.advice.scheduler} ${messages.advice.missing}.`,
      quota: {
        ...quotaAdvice,
        window: (minutes: string) => format(quotaAdvice.window, minutes),
        rule: (strategy: keyof typeof quotaAdviceStyles, below: number) => format(quotaAdvice.rule, quotaAdviceStyles[strategy], below),
      },
      remedies: {
        ...remedy,
        stopProvider: (name: string) => format(remedy.stopProvider, name),
        narrow: (name: string, cap: number, until: string) => format(remedy.narrow, name, cap, until),
        reset: (name: string) => format(remedy.reset, name),
      },
    },
    digest: {
      title: digest.title,
      host: digest.host,
      workersPartial: (active: number, unknown: number) => format(digest.workersPartial, active, unknown),
      workers: (active: number | null | undefined) => format(digest.workers, active ?? digest.workersUnavailable),
      quotas: messages.advice.headings.quotas,
      metrics: digestMetricsMessages(messages.digestMetrics.labels, formatters, unknown),
    },
    conflicts: { none: conflicts.none, window: conflictDays, top: (count: number) => format(conflicts.top, count) },
    threads: {
      ...thread,
      background: (count: number | null) => format(thread.background, count),
      oldestWait: (ms: number) => format(thread.oldestWait, Math.floor(ms / millisecondsPerSecond)),
      threshold: (value: number) => format(thread.threshold, value),
    },
    noBoard,
    board: boardMessages(board, unknown, of),
    host: {
      ...host,
      unknown,
      number: formatters.number,
      load: (value: string, cpus: number) => format(host.load, value, cpus),
      diskSpace: (available: string, total: string) => `${available} ${of} ${total} ${host.diskSpace}`,
    },
    resetTime: formatters.resetTime,
  };
}

function boardMessages(board: LocaleMessages['board'], unknown: string, of: string) {
  const { compact, human } = board;
  return {
    compact: {
      stages: board.compactStages,
      heading: (tasks: number) => `${compact.heading}=${tasks}`,
      counts: (ready: number, waiting: number, backlog: number, openPrs: number) => format(compact.counts, ready, waiting, backlog, openPrs),
    },
    human: {
      ...human,
      unknown,
      stages: { ...human.stages, ci: 'CI' },
      counts: (ready: number | string, active: number | string, backlog: number | string) => format(human.counts, ready, active, backlog),
      elapsed: (hours: number, minutes: number) => format(human.elapsed, hours, minutes),
      step: (stage: string, elapsed: string) => format(human.step, stage, elapsed),
      ratio: (count: number, total: number) => `${count} ${of} ${total}`,
    },
  };
}

function digestMetricsMessages(copy: LocaleMessages['digestMetrics']['labels'], formatters: LocaleFormatters, unknown: string) {
  const metric = (value: unknown) => typeof value === 'number' ? formatters.metric(value) : unknown;
  return {
    delivery(data: Record<string, unknown> | null) {
      const { runsPerDelivery, baseMoveReruns } = data ?? {};
      return `${copy.delivery}\n${copy.attempts}: ${metric(runsPerDelivery)} · ${copy.reruns}: ${metric(baseMoveReruns)}\n${deliveryWasteBrief(data ?? {}, copy.timing, unknown)}`;
    },
    messages(data: Record<string, unknown> | null) {
      const { inbound, noIntent, duplicateFyi, perHour } = data ?? {};
      const fields = [`${copy.inbound}: ${metric(inbound)}`, `${copy.noIntent}: ${metric(noIntent)}`, `${copy.duplicates}: ${metric(duplicateFyi)}`];
      if (typeof perHour === 'number') fields.push(`${copy.perHour}: ${formatters.metric(perHour)}`);
      return `${copy.messages}\n${fields.join(' · ')}`;
    },
  };
}

const fallback = buildLocale(defaultLocale);
const locales = new Map(Array.from(localeEntries, ([language, entry]) => [language, buildLocale(entry)]));

/** Match the primary language subtag. Unsupported tags use English. */
export function localeMessages(language: string) {
  return locales.get(language.trim().toLowerCase().split('-')[0]) ?? fallback;
}

export const compactQuotaMessages = {
  credits: 'credits', left: 'left', exhausted: 'exhausted', expired: 'expired', resets: 'resets',
  ordinaryUsageDisallowed: 'ordinary usage disallowed',
};

export function scheduleHealthLine(ids: string, backend: string, status: string, reason: string) {
  return `${ids} [${backend}] ${status}: ${reason}`;
}

export function conflictsSenseLine(brief: string, actNow: string) {
  return `${brief} · act-now=${actNow}\n`;
}

export function teamStatusLine(team: { productive: number | null; waiting: number | null; unknown: number | null;
  desiredProductive: number; hardLimit: number | null }) {
  const { unknown } = fallback.quota;
  return `Team: productive=${team.productive ?? unknown} waiting=${team.waiting ?? unknown} unknown=${team.unknown ?? unknown} desired=${team.desiredProductive} hard-limit=${team.hardLimit ?? unknown}`;
}
