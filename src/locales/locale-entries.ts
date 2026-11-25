import english from './en.json' with { type: 'json' };
import russian from './ru.json' with { type: 'json' };
import { localeFormatters, type LocaleFormatters } from './locale-formatters.js';

type LocaleMessages = typeof english & { board: { compactStages: Partial<Record<string, string>> } };
type ConflictDays = (days: number) => string;
export type LocaleEntry = { messages: LocaleMessages; formatters: LocaleFormatters; conflictDays: ConflictDays };

const russianPlural = new Intl.PluralRules('ru');
const russianDay: Record<Intl.LDMLPluralRule, string> = {
  zero: 'дней', one: 'день', two: 'дня', few: 'дня', many: 'дней', other: 'дней',
};

export const defaultLocale: LocaleEntry = {
  messages: english,
  formatters: localeFormatters('en'),
  conflictDays: days => `Conflicts over ${days} ${days === 1 ? 'day' : 'days'}`,
};

export const localeEntries: ReadonlyMap<string, LocaleEntry> = new Map([
  ['en', defaultLocale],
  ['ru', {
    messages: russian,
    formatters: localeFormatters('ru'),
    conflictDays: days => `Конфликты за ${days} ${russianDay[russianPlural.select(days)]}`,
  }],
]);
