import { defaultBlock } from './config-examples.js';

/** Refuse incomplete markers and locate stale or invalid selectors before writing. */
export function refreshDefaults(source: string, refresh: boolean, report: (offset: number, message: string) => void): string {
  const pattern = /<!-- defaults:start ([^>]+) -->\n([\s\S]*?)\n<!-- defaults:end -->/g;
  const remainder = source.replace(pattern, '');
  const malformed = remainder.indexOf('<!-- defaults:');
  if (malformed >= 0) report(source.indexOf(remainder.slice(malformed)), 'Malformed defaults markers');
  return source.replace(pattern, (block, keys: string, body: string, offset: number) => {
    try {
      const expected = defaultBlock(keys);
      if (!refresh && body !== expected) report(offset, 'Stale defaults; run make docs-refresh');
      return refresh ? `<!-- defaults:start ${keys} -->\n${expected}\n<!-- defaults:end -->` : block;
    } catch (error) {
      report(offset, String(error));
      return block;
    }
  });
}
