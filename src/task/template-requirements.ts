import { english } from '../config/task-headings.js';
import type { markdownLines } from '../cli/markdown-source.js';

export class InvalidIssueRequirements extends Error {}

/** Select template sections by structural headings, retaining their original text. */
export function templateRequirements(body: string, lines: ReturnType<typeof markdownLines>, names = english.sections): string | null {
  const headings = lines.filter(item => !item.code && /^ {0,3}#{1,2}(?:[ \t]+|\r?$)/.test(item.line));
  const selected = headings.filter(item => names.some(name => item.line.trimEnd() === `## ${name}`));
  if (!selected.some(item => item.line.trimEnd() === `## ${names[0]}`)) return null;
  if (names.some(name => selected.filter(item => item.line.trimEnd() === `## ${name}`).length !== 1)) throw new InvalidIssueRequirements(`Incomplete or ambiguous template requirements sections; expected headings: ${names.map(name => `## ${name}`).join(', ')}`);
  return selected.map(item => {
    const end = headings[headings.indexOf(item) + 1]?.offset;
    return body.slice(item.offset, end).trimEnd();
  }).join('\n\n');
}
