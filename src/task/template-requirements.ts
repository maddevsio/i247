import type { markdownLines } from '../cli/markdown-source.js';

/** Select template sections by structural headings, retaining their original text. */
export function templateRequirements(body: string, lines: ReturnType<typeof markdownLines>): string | null {
  const names = ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'];
  const headings = lines.filter(item => !item.code && /^ {0,3}#{1,2}(?:[ \t]+|\r?$)/.test(item.line));
  const selected = headings.filter(item => names.some(name => item.line.trimEnd() === `## ${name}`));
  if (!selected.some(item => item.line.trimEnd() === '## Problem / goal')) return null;
  if (names.some(name => selected.filter(item => item.line.trimEnd() === `## ${name}`).length !== 1)) throw new Error('Incomplete or ambiguous template requirements sections');
  return selected.map(item => {
    const end = headings[headings.indexOf(item) + 1]?.offset;
    return body.slice(item.offset, end).trimEnd();
  }).join('\n\n');
}
