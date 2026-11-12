import { findingRows } from './finding-rows.js';
import { findingHeader } from './finding-template.js';

interface FindingIssue { number: number; title: string; body: string | null; updated_at: string; html_url: string; state: string; labels: { name: string }[] }

/** Reuse board records; fix task closure alone never establishes runtime verification. */
export function findingsProjection(now: number, issues: FindingIssue[]) {
  return issues.filter(issue => issue.state === 'open' && issue.labels.some(label => label.name === 'finding')).map(issue => {
    const body = issue.body ?? '';
    const header = findingHeader(body, issue.title);
    const fixes = header.fixedBy === '—' ? [] : header.fixedBy.split(', ');
    const rows = body.includes('| # | Problem | Seen | Fix | Status |') ? findingRows(body) : [];
    const closed = rows.length > 0 && rows.every(row => row.state === 'closed');
    return { number: issue.number, title: issue.title, url: issue.html_url, class: header.class, occurrences: `${header.occurrences}${header.lowerBound}`, fixes, rows,
      suggestClosing: closed && now - Date.parse(issue.updated_at) >= 86400000 };
  });
}
