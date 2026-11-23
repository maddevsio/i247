const MAX_FACT_CHARACTERS = 300;

const clean = (value: string) => {
  const normalized = value.replace(/[\r\n]+/g, ' ').replace(/⛔/gu, '❔');
  const characters = Array.from(normalized);
  return characters.length > MAX_FACT_CHARACTERS ? characters.slice(0, MAX_FACT_CHARACTERS).join('') + '… (full: --format json)' : normalized;
};

/** Compact facts share escaping, omission and ordering; observation stays outside rendering. */
export function facts(value: object): string[] {
  const entries: [string, unknown][] = Object.entries(value);
  return entries.flatMap(([key, item]) => {
    if (item === null || item === undefined || item === '') return [];
    if (Array.isArray(item)) return item.flatMap((entry: unknown) => {
      const row = facts({ value: entry }).map(line => line.replace(/^value[.:] ?/, '')).join(' · ');
      return row ? [`${clean(key)}: ${row}`] : [];
    });
    if (typeof item === 'object') return facts(item).map(line => `${clean(key)}.${line}`);
    return [`${clean(key)}: ${clean(String(item))}`];
  });
}
export function text(summary: string, value: object, next: string, unabridged: string[] = []): string {
  return [...new Set([clean(summary), ...facts(value), ...unabridged]), `next: ${clean(next)}`].join('\n') + '\n';
}

export function operation(command: string, result: unknown): string {
  const { next = 'Inspect the result; --format json for full facts.', ...details } = result as { next?: string; status?: string; ready?: boolean; passed?: boolean };
  return text(`${command} ${details.status ?? resultStatus(details)}`, details, next);
}

function resultStatus({ ready, passed }: { ready?: boolean; passed?: boolean }): string {
  if (ready !== undefined) return ready ? '✅ ready' : '❔ blocked';
  if (passed !== undefined) return passed ? '✅ passed' : '❌ failed';
  return 'result';
}
