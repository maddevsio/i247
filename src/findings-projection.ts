import { z } from 'zod';
import { github } from './pr-observation.js';
import { findingHeader } from './finding-template.js';

interface FindingIssue { number: number; title: string; body: string | null; updated_at: string; html_url: string; state: string; labels: { name: string }[] }

/** Reuse board issues and known fix states; external fix references use the existing GitHub boundary. */
export function findingsProjection(repository: string, now: number, issues: FindingIssue[]) {
  return issues.filter(issue => issue.state === 'open' && issue.labels.some(label => label.name === 'finding')).map(issue => {
    const header = findingHeader(issue.body ?? '');
    const fixes = header.fixedBy === '—' ? [] : header.fixedBy.split(', ');
    const closed = fixes.length > 0 && fixes.every(reference => {
      const match = /^(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#([1-9]\d*)$/.exec(reference);
      if (!match) return false;
      const target = match[1] ?? repository;
      const known = target === repository ? issues.find(item => item.number === Number(match[2])) : undefined;
      return (known?.state ?? z.object({ state: z.enum(['open', 'closed']), pull_request: z.never().optional() }).parse(github(`repos/${target}/issues/${match[2]}`)).state) === 'closed';
    });
    return { number: issue.number, title: issue.title, url: issue.html_url, class: header.class, occurrences: `${header.occurrences}${header.lowerBound}`, fixes,
      suggestClosing: closed && now - Date.parse(issue.updated_at) >= 86400000 };
  });
}
