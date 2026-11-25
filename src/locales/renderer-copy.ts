import { millisecondsPerSecond } from '../model/time-units.js';

const russianDay: Record<Intl.LDMLPluralRule, string> = {
  zero: 'дней', one: 'день', two: 'дня', few: 'дня', many: 'дней', other: 'дней',
};
const russianPlural = new Intl.PluralRules('ru');

function copyFor(russian: boolean) {
  const unknown = russian ? 'неизвестно' : 'unknown';
  const of = russian ? 'из' : 'of';
  const advice = adviceCopy(russian);
  return {
    russian,
    quota: quotaCopy(russian, unknown),
    capacity: capacityCopy(russian, unknown),
    advice,
    digest: {
      title: russian ? 'Сводка' : 'Digest', quotas: advice.headings.quotas, host: russian ? 'Хост' : 'Host',
      workers: (active: number | null | undefined) => russian ? `Воркеры\nАктивные: ${active ?? 'нет полных данных'}`
        : `Workers\nActive: ${active ?? 'incomplete data'}`,
      metrics: digestMetricsCopy(russian, unknown),
    },
    conflicts: {
      window: (days: number) => russian ? `Конфликты за ${days} ${russianDay[russianPlural.select(days)]}`
        : `Conflicts over ${days} ${days === 1 ? 'day' : 'days'}`,
      top: (count: number) => russian ? `топ-${count}` : `top ${count}`,
      none: russian ? 'нет конфликтов' : 'no conflicts',
    },
    threads: threadCopy(russian),
    noBoard: russian ? 'Задачи: новых данных нет.' : 'Board: No new data.',
    board: boardCopy(russian, unknown, of),
    host: {
      unknown,
      load: (value: string, cpus: number) => russian ? `Нагрузка за 5 мин: ${value} на ${cpus} CPU` : `Load over 5m: ${value} on ${cpus} CPU`,
      diskFree: russian ? 'Диск: свободно' : 'Disk: free',
      diskSpace: (available: string, total: string) => `${available} ${of} ${total} ${russian ? 'ГБ' : 'GB'}`,
    },
  };
}

function digestMetricsCopy(russian: boolean, unknown: string) {
  const numbers = new Intl.NumberFormat(russian ? 'ru' : 'en', { maximumFractionDigits: 2 });
  const metric = (value: unknown) => typeof value === 'number' ? numbers.format(value) : unknown;
  const copy = russian
    ? { delivery: 'Поставки', attempts: 'Попытки CI на поставку', reruns: 'Повторы при смене базы', messages: 'Сообщения CRD',
        inbound: 'Входящие', noIntent: 'Без распознанного типа', duplicates: 'Повторные fyi', perHour: 'Входящих за час' }
    : { delivery: 'Deliveries', attempts: 'CI attempts per delivery', reruns: 'Base-change reruns', messages: 'CRD messages',
        inbound: 'Inbound', noIntent: 'Unrecognized intent', duplicates: 'Duplicate fyi', perHour: 'Inbound in the last hour' };
  return {
    delivery(data: Record<string, unknown> | null) {
      const { runsPerDelivery, baseMoveReruns } = data ?? {};
      return `${copy.delivery}\n${copy.attempts}: ${metric(runsPerDelivery)} · ${copy.reruns}: ${metric(baseMoveReruns)}`;
    },
    messages(data: Record<string, unknown> | null) {
      const { inbound, noIntent, duplicateFyi, perHour } = data ?? {};
      const fields = [`${copy.inbound}: ${metric(inbound)}`, `${copy.noIntent}: ${metric(noIntent)}`, `${copy.duplicates}: ${metric(duplicateFyi)}`];
      if (typeof perHour === 'number') fields.push(`${copy.perHour}: ${numbers.format(perHour)}`);
      return `${copy.messages}\n${fields.join(' · ')}`;
    },
  };
}

function boardCopy(russian: boolean, unknown: string, of: string) {
  const compactStages: Partial<Record<string, string>> = russian
    ? { implementation: 'разработка', ci: 'CI', review: 'ревью', delivery: 'поставка' } : {};
  return {
    compact: {
      stages: compactStages,
      heading: (tasks: number) => `${russian ? 'Открытые задачи' : 'open tasks'}=${tasks}`,
      counts: (ready: number, waiting: number, backlog: number, openPrs: number) => russian
        ? `Готовы=${ready}; ожидают=${waiting}; бэклог=${backlog}; открытые PR=${openPrs}`
        : `ready=${ready}; waiting=${waiting}; backlog=${backlog}; open PRs=${openPrs}`,
    },
    human: {
      title: russian ? 'Задачи' : 'Tasks',
      unknown,
      incomplete: russian ? 'Норма: нет полных данных' : 'Norm: incomplete data',
      counts: (ready: number | string, active: number | string, backlog: number | string) => russian
        ? `Готовы к работе: ${ready} · В работе: ${active} · Бэклог: ${backlog}`
        : `Ready: ${ready} · In progress: ${active} · Backlog: ${backlog}`,
      over: russian ? '⚠ Дольше нормы' : '⚠ Over norm',
      within: russian ? 'В пределах нормы' : 'Within norm',
      unknownAge: russian ? 'Возраст неизвестен' : 'Age unknown',
      ratio: (count: number, total: number) => `${count} ${of} ${total}`,
      stages: {
        implementation: russian ? 'Разработка' : 'Implementation', ci: 'CI', review: russian ? 'Ревью' : 'Review',
        delivery: russian ? 'Доставка' : 'Delivery', done: russian ? 'Завершено' : 'Done',
      },
      elapsed: (hours: number, minutes: number) => russian ? `${hours} ч ${minutes} мин` : `${hours}h ${minutes}m`,
      step: (stage: string, elapsed: string) => russian ? `шаг: ${stage} · в работе ${elapsed} при норме 1 ч`
        : `step: ${stage} · working ${elapsed} against 1h norm`,
    },
  };
}

function quotaCopy(russian: boolean, unknown: string) {
  return {
    unknown,
    credit: russian ? { label: 'Кредиты', unlimited: 'без ограничений', available: 'есть', none: 'нет' }
      : { label: 'Credits', unlimited: 'unlimited', available: 'available', none: 'none' },
    window: russian ? { label: 'окно', monthly: 'месячная квота', remaining: 'осталось', reset: 'сброс', expired: 'окно истекло' }
      : { label: 'window', monthly: 'monthly quota', remaining: 'remaining', reset: 'reset', expired: 'expired window' },
    pool: russian ? 'Пул' : 'Pool',
    resets: russian ? 'Банк RESET' : 'RESET bank',
    lastKnown: russian ? { label: 'Последние известные данные', ageUnknown: 'возраст неизвестен' }
      : { label: 'last known', ageUnknown: 'age unknown' },
  };
}

function capacityCopy(russian: boolean, unknown: string) {
  return {
    heading: russian ? 'Ресурсы' : 'Capacity',
    observation: russian ? 'Данные' : 'Observation',
    freshness: russian ? { stale: 'устарели', unknown: 'неизвестны' } : { stale: 'stale', unknown },
    missing: { unknown, unavailable: russian ? 'данные недоступны' : 'observation unavailable' },
    lastKnown: russian ? 'последние известные данные' : 'last known',
    ordinary: {
      available: russian ? 'обычная квота доступна' : 'ordinary quota available',
      unavailable: russian ? 'обычная квота ограничена' : 'ordinary quota limited',
      unverified: russian ? 'обычная квота не подтверждена' : 'ordinary quota unverified',
      'credits continuation': russian
        ? 'обычная квота ограничена; продолжение за кредиты разрешено политикой'
        : 'ordinary quota limited; credits continuation permitted by policy',
    },
    summary: russian
      ? { available: 'доступно', unavailable: 'недоступно', unverified: 'не подтверждено', 'credits continuation': 'продолжение за кредиты' }
      : { available: 'available', unavailable: 'unavailable', unverified: 'unverified', 'credits continuation': 'credits continuation' },
    monthlyExhausted: russian ? 'месячная квота исчерпана' : 'monthly quota exhausted',
    policy: russian ? 'Ограничение' : 'Policy',
    githubBudgetLow: russian ? 'GitHub: бюджет низкий.' : 'GitHub: budget low.',
  };
}

function remedyCopy(russian: boolean) {
  return {
    credits: russian ? 'Политика разрешает продолжение за кредиты.' : 'Policy permits continuation on credits.',
    observation: russian ? 'Порог превышен в режиме наблюдения.' : 'Threshold crossed in observation mode.',
    stopGitHub: russian ? 'примени настроенную остановку для GitHub' : 'apply the configured GitHub stop',
    stopProvider: (name: string) => russian ? `приостанови новые назначения на ${name}` : `pause new ${name} assignments`,
    act: russian ? 'Действуй' : 'Act',
    resetUnknown: russian ? ' (время сброса неизвестно)' : ' (reset time unknown)',
    untilListedReset: russian ? ' до указанного сброса' : ' until the listed reset',
    until: russian ? 'до' : 'until',
    narrow: (name: string, cap: number, until: string) => russian
      ? `Действуй: соблюдай лимит для ${name} — ${cap} исполнителей${until}.`
      : `Act: observe the ${name} cap of ${cap} implementers${until}.`,
    reset: (name: string) => russian ? `Настроенное действие: сброс квоты ${name} через capacity-reset.`
      : `Configured action: reset the ${name} quota via capacity-reset.`,
    notify: russian ? 'Настроенное действие: уведомление.' : 'Configured action: notify.',
  };
}

function adviceCopy(russian: boolean) {
  const missing = russian ? 'не измерено' : 'unmeasured';
  return {
    missing,
    scheduler: `${russian ? 'Состояние планировщика' : 'Scheduler state'} ${missing}.`,
    decide: russian ? 'Решай сам по доступным данным.' : 'Decide using the available evidence.',
    normal: russian ? 'Действие не требуется.' : 'No action required.',
    noObservations: russian ? 'Наблюдения отсутствуют.' : 'No observations.',
    headings: russian ? { team: 'Команда', quotas: 'Квоты' } : { team: 'Team', quotas: 'Quotas' },
    quota: quotaAdviceCopy(russian),
    remedies: remedyCopy(russian),
  };
}

function quotaAdviceCopy(russian: boolean) {
  const strategies = russian ? { notify: 'уведомление', narrow: 'ограничение', stop: 'остановка' }
    : { notify: 'notify', narrow: 'narrow', stop: 'stop' };
  return {
    intervals: russian ? { weekly: 'недельная квота', fiveHours: 'пятичасовая квота' }
      : { weekly: 'weekly quota', fiveHours: 'five-hour quota' },
    window: (minutes: string) => russian ? `квота за ${minutes} мин` : `${minutes}-minute quota`,
    backoff: russian ? 'проверка квоты временно отложена' : 'quota check temporarily deferred',
    tokenExpired: russian ? 'токен истёк' : 'token expired',
    measurementMissing: russian ? 'текущее измерение отсутствует' : 'current measurement missing',
    unmeasured: russian ? 'остаток не измерен' : 'remaining quota unmeasured',
    unknown: russian ? 'квота неизвестна' : 'quota unknown',
    disallowed: russian ? 'источник запрещает обычное использование' : 'source disallows ordinary usage',
    rule: (strategy: keyof typeof strategies, below: number) => russian ? `${strategies[strategy]} при остатке ниже ${below}%`
      : `${strategies[strategy]} below ${below}%`,
    incomplete: russian ? 'остаток измерен не полностью' : 'remaining quota incompletely measured',
    unresolved: russian ? 'остаток в одном или нескольких пулах не измерен. Не подтверждены правила'
      : 'remaining quota in one or more pools is unmeasured. Unresolved rules',
  };
}

function threadCopy(russian: boolean) {
  return {
    title: russian ? 'Треды T3' : 'T3 threads',
    execution: russian
      ? { running: 'работает', runtime: 'ждёт ответа среды', thread: 'ждёт тред', completed: 'завершил работу', unknown: 'состояние неизвестно' }
      : { running: 'running', runtime: 'waiting on runtime request', thread: 'waiting on thread', completed: 'completed', unknown: 'state unknown' },
    background: (count: number | null) => russian ? `ждёт фоновые операции (${count})` : `waiting on background operations (${count})`,
    context: russian ? 'контекст' : 'context',
    queue: russian ? { label: 'очередь', unavailable: 'очередь не измерена', atLeast: 'не менее ' }
      : { label: 'queue', unavailable: 'queue unavailable', atLeast: 'at least ' },
    oldestWait: (ms: number) => russian ? `старейшее ожидание ${Math.floor(ms / millisecondsPerSecond)} с` : `oldest wait ${Math.floor(ms / millisecondsPerSecond)}s`,
    threshold: (value: number) => russian ? `превышен порог ${value}` : `threshold ${value} crossed`,
  };
}

const en = copyFor(false);
const ru = copyFor(true);

export function rendererCopy(language: string) {
  return language.startsWith('ru') ? ru : en;
}

export function roleAdviceCopy(russian: boolean) {
  return (russian ? ru : en).advice;
}

export const compactQuotaCopy = {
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
  const { unknown } = en.quota;
  return `Team: productive=${team.productive ?? unknown} waiting=${team.waiting ?? unknown} unknown=${team.unknown ?? unknown} desired=${team.desiredProductive} hard-limit=${team.hardLimit ?? unknown}`;
}
