export function localeFormatters(language: string) {
  const metrics = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  return {
    resetTime,
    metric: (value: number) => metrics.format(value),
    number: (value: number, digits: number) => new Intl.NumberFormat(language, {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(value),
  };
}

export type LocaleFormatters = ReturnType<typeof localeFormatters>;

function resetTime(value: string, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: timezone,
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
  }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.day}.${parts.month} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}
