import { prReference } from './pr-reference.js';
import type { prStatus } from './pr-readiness.js';

export const start = '<!-- project-24-7:readiness:start -->';
export const end = '<!-- project-24-7:readiness:end -->';

const references = (refs: string[]) => refs.map(prReference).join(', ');

export function readinessMarkdown(status: ReturnType<typeof prStatus>): string {
  const rows = status.body.acRows.filter(row => row.evidence.length).map(row => `- ${row.id}: ${references(row.evidence)}`);
  const final = ['ci', 'review', 'decision'].flatMap((source, index) => {
    const gates = status.finalChecks.filter(row => row.source === source);
    if (source === 'decision' && gates.length === 0) return [];
    const passed = gates.length > 0 && gates.every(row => row.passed);
    return `- [${passed ? 'x' : ' '}] ${['Full CI green on exact head', 'Independent review passed', 'Product acceptance passed'][index]}${passed ? ` (${references(gates.flatMap(row => row.refs))})` : ''}`;
  });
  return ['## Summary', '', status.body.summary || 'Implementation pending.', '', `Closes #${status.body.issue}`, '',
    '## Evidence', '', `Candidate: ${prReference(`https://github.com/${status.repository}/commit/${status.head}`)}`, '', ...rows, '',
    '## Notes', '', status.body.notes || 'None.', '', '## Final acceptance', '', ...final, ''].join('\n');
}

export class UnmanagedPrSections extends Error {}

export function unmanagedPrSections(body: string) {
  const headings = body.match(/^ {0,3}#{1,6}[ \t]+.*$|^ {0,3}\S.*\r?\n {0,3}(?:=+|-+)[ \t]*$/gm) ?? [];
  const unmanaged = headings.filter(heading => !/^## (Summary|Evidence|Readiness|Notes|Final acceptance)[ \t]*$/.test(heading));
  if (unmanaged.length === 0) return;
  const names = unmanaged.map(heading => heading.replace(/^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/, '$1').split('\n', 1)[0].trim());
  return new UnmanagedPrSections(`PR body contains unsupported headings: ${names.map(name => JSON.stringify(name)).join(', ')}. Move the sections to Notes or an issue comment`);
}

/** Refuse extra sections and malformed legacy markers before replacing the presentation. */
export function replaceReadiness(body: string, section: string): string {
  const starts = body.split(start).length - 1;
  const ends = body.split(end).length - 1;
  if (starts !== ends || starts > 1 || starts === 1 && body.indexOf(end) < body.indexOf(start)) throw new Error('Malformed or duplicate readiness markers; repair explicitly before retry');
  const unmanaged = unmanagedPrSections(body);
  if (unmanaged) throw unmanaged;
  return section;
}
