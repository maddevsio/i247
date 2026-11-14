import { prStatus } from './pr-readiness.js';

export const start = '<!-- project-24-7:readiness:start -->';
export const end = '<!-- project-24-7:readiness:end -->';

const cell = (value: string) => value.replace(/\b[a-f0-9]{40}\b/g, sha => sha.slice(0, 7)).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');
const references = (refs: string[]) => refs.map(ref => `[evidence](${ref.replaceAll('|', '%7C').replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('<', '%3C').replaceAll('>', '%3E').replace(/\b[a-f0-9]{40}\b/g, sha => sha.slice(0, 7))})`).join(', ');

export function readinessMarkdown(status: ReturnType<typeof prStatus>): string {
  const labels = { verified: '🟢 Verified', 'in-progress': '🟡 In progress', failed: '🔴 Failed' };
  const rows = status.body.acRows.map(row => `| ${row.id} | ${labels[row.status]} | ${references(row.evidence) || 'Pending'} | ${cell(row.remaining)} |`);
  const final = ['ci', 'review', 'decision'].map((source, index) => {
    const gates = status.finalChecks.filter(row => row.source === source);
    const passed = gates.length > 0 && gates.every(row => row.passed);
    return `- [${passed ? 'x' : ' '}] ${['Full CI green on exact head', 'Independent review passed', 'Product acceptance passed'][index]}${passed ? ` (${references(gates.flatMap(row => row.refs))})` : ''}`;
  });
  return ['## Summary', '', status.body.summary || 'Implementation pending.', '', `Closes #${status.body.issue}`, '',
    '## Readiness', '', `Candidate: [${status.head.slice(0, 7)}](https://github.com/${status.repository}/commit/${status.head.slice(0, 7)})`, '',
    '| Criterion | Status | Evidence | Remaining work / owner |', '| --- | --- | --- | --- |', ...rows, '',
    '## Notes', '', status.body.notes || 'None.', '', '## Final acceptance', '', ...final, ''].join('\n');
}

/** Refuse malformed legacy markers before replacing the complete presentation. */
export function replaceReadiness(body: string, section: string): string {
  const starts = body.split(start).length - 1;
  const ends = body.split(end).length - 1;
  if (starts !== ends || starts > 1 || starts === 1 && body.indexOf(end) < body.indexOf(start)) throw new Error('Malformed or duplicate readiness markers; repair explicitly before retry');
  return section;
}
