import { restoreCriteria } from '../cli/markdown-source.js';
import type { prStatus } from '../pr/pr-readiness.js';
import { prReference } from '../pr/pr-reference.js';

/** Keep requirement text in the first column; statuses are a disposable projection. */
export function issueReadiness(body: string, status: ReturnType<typeof prStatus>): string {
  const labels = { verified: '🟢 Verified', 'in-progress': '🟡 In progress', failed: '🔴 Failed' };
  const cell = (value: string) => value.replace(/\b[a-f0-9]{40}\b/g, sha => sha.slice(0, 7)).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');
  return restoreCriteria(body).replace(/(^## Acceptance criteria[^\n]*\n)([\s\S]*?)(?=^## |$(?![\s\S]))/m, (_section, heading: string, criteria: string) => {
    const rows = criteria.split('\n').flatMap(line => {
      const match = /^\s*- \[[ xX]\]\s*(\*\*(AC-\d+)\*\*.*)$/.exec(line);
      if (!match) return [];
      const row = status.body.acRows.find(row => row.id === match[2])!;
      return [`| ${match[1].replaceAll('|', '&#124;')} | ${labels[row.status]} | ${row.evidence.map(prReference).join(', ') || 'Pending'} | ${cell(row.remaining)} |`];
    });
    return heading + criteria.match(/^\s*/)![0] + '| Criterion | Status | Evidence | Remaining work / owner |\n| --- | --- | --- | --- |\n' + rows.join('\n') + criteria.match(/\s*$/)![0];
  });
}
