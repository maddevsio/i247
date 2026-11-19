function copyFor(russian: boolean) {
  const unknown = russian ? 'неизвестно' : 'unknown';
  const of = russian ? 'из' : 'of';
  const compactStages: Partial<Record<string, string>> = russian
    ? { implementation: 'разработка', ci: 'CI', review: 'ревью', delivery: 'поставка' } : {};
  return {
    board: {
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
    },
    host: {
      unknown,
      load: (value: string, cpus: number) => russian ? `Нагрузка за 5 мин: ${value} на ${cpus} CPU` : `Load over 5m: ${value} on ${cpus} CPU`,
      diskFree: russian ? 'Диск: свободно' : 'Disk: free',
      diskSpace: (available: string, total: string) => `${available} ${of} ${total} ${russian ? 'ГБ' : 'GB'}`,
    },
  };
}

const en = copyFor(false);
const ru = copyFor(true);

export function rendererCopy(language: string) {
  return language.startsWith('ru') ? ru : en;
}
