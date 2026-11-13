import { prStatus } from './pr-readiness.js';

export const start = '<!-- project-24-7:readiness:start -->';

export const end = '<!-- project-24-7:readiness:end -->';

const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');

export function readinessMarkdown(status: ReturnType<typeof prStatus>): string {
  const header = [start, '## Readiness', `**Freshness:** ${status.strategy}`, '', `**${status.disposition}.**`, `**Scope:** ${cell(status.scope)}`, `**Owner:** ${cell(status.owner)}`, `**Wait:** ${cell(status.wait)}`, `**Next:** ${cell(status.next)}`, `**Publication:** ${cell(status.publication)}`, ...(status.workerDeclaration ? [`**Worker declaration (historical):** ${cell(status.workerDeclaration.reason)}; next: ${cell(status.workerDeclaration.next)}`] : []), '', `**${status.readiness}.** Candidate: \`${status.head}\`; work cycle: ${status.cycle}.`, '',
    '| Criterion | Status | Evidence owner / SHA / cycle / references | Next action |', '| --- | --- | --- | --- |'];
  const rows = status.rows.map(row => `| ${cell(row.id)} — ${cell(row.meaning)}${row.requiredForDelivery ? '' : ' (optional criterion)'} | ${cell(row.status)} | ${cell(row.owner)}; SHA \`${row.sha}\`; cycle ${row.cycle}; ${row.refs.map(ref => `[evidence](${ref})`).join(', ') || `missing; expected source: ${row.sourceRefs.map(ref => `[source](${ref})`).join(', ')}`} | ${cell(row.next)} |`);
  return [...header, ...rows, end].join('\n');
}

/** Preserve every byte outside the single complete managed section. */
export function replaceReadiness(body: string, section: string): string {
  const starts = body.split(start).length - 1;
  const ends = body.split(end).length - 1;
  if (starts === 0 && ends === 0) return `${body}${body.endsWith('\n') ? '\n' : '\n\n'}${section}\n`;
  if (starts !== 1 || ends !== 1 || body.indexOf(end) < body.indexOf(start)) throw new Error('Malformed or duplicate readiness markers; repair explicitly before retry');
  return body.slice(0, body.indexOf(start)) + section + body.slice(body.indexOf(end) + end.length);
}
