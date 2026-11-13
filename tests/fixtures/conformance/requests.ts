import { expect } from 'vitest';
import { stripIgnoredCharacters } from 'graphql';

/** Preserve wire meaning across JSON key order, GraphQL whitespace and receipt times. */
function normalized(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map(item => normalized(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([name, item]) => [name, normalized(item, name)]));
  if (typeof value !== 'string') return value;
  if (key === 'query') return stripIgnoredCharacters(value);
  const text = value.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, '<timestamp>');
  try { return normalized(JSON.parse(text)); } catch { /* Prose remains byte-sensitive. */ }
  return text.replace(/```json\n([\s\S]*?)\n```/g, (_block, json: string) => `\`\`\`json\n${JSON.stringify(normalized(JSON.parse(json)))}\n\`\`\``);
}
export function checkPayload(actual: string, expected: string) {
  expect(normalized(actual)).toEqual(normalized(expected));
}
