import { format } from 'node:util';
import { millisecondsPerSecond } from '../model/time-units.js';
import { defaultLocale, localeEntries, type LocaleEntry } from './locale-entries.js';

type LocaleMessages = LocaleEntry['messages'];

function buildLocale({ messages, formatters, conflictDays }: LocaleEntry) {
  const { unknown, conflicts, noBoard } = messages.common;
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
    conflicts: { none: conflicts.none, window: conflictDays, top: (count: number) => format(conflicts.top, count) },
    threads: {
      ...thread,
      background: (count: number | null) => format(thread.background, count),
      oldestWait: (ms: number) => format(thread.oldestWait, Math.floor(ms / millisecondsPerSecond)),
      threshold: (value: number) => format(thread.threshold, value),
    },
    noBoard,
    board: boardMessages(board),
    resetTime: formatters.resetTime,
  };
}

function boardMessages(board: LocaleMessages['board']) {
  const { compact } = board;
  return {
    compact: {
      stages: board.compactStages,
      heading: (tasks: number) => `${compact.heading}=${tasks}`,
      counts: (ready: number, waiting: number, backlog: number, openPrs: number) => format(compact.counts, ready, waiting, backlog, openPrs),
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
