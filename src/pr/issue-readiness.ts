import { abbreviateCommitSha } from '../model/git-identity.js';
import { managedSection } from '../cli/markdown-source.js';
import type { prStatus } from './pr-readiness.js';
import { prReference } from './pr-reference.js';

/** Readiness is a projection outside the unchanged requirement sections. */
export function issueReadiness(body: string, status: ReturnType<typeof prStatus>): string {
  if (!status.body.acRows.length) return body;
  const start = '<!-- project-24-7:issue-readiness:start -->';
  const end = '<!-- project-24-7:issue-readiness:end -->';
  const labels = { verified: '🟢 Verified', 'in-progress': '🟡 In progress', failed: '🔴 Failed' };
  const cell = (value: string) => value.replace(/\b[a-f0-9]{40}\b/g, abbreviateCommitSha).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');
  const rows = status.body.acRows.map(row => `| ${row.id} | ${labels[row.status]} | ${row.evidence.map(prReference).join(', ') || 'Pending'} | ${cell(row.remaining)} |`);
  const text = [start, '## Readiness', '', '| Criterion | Status | Evidence | Remaining work / owner |', '| --- | --- | --- | --- |', ...rows, end].join('\n');
  const section = managedSection(body, start, end);
  return section ? body.slice(0, section.start) + text + body.slice(section.end) : text + '\n\n' + body;
}
