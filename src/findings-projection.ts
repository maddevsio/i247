import { z } from 'zod';
import { github, githubPages } from './pr-observation.js';
import { findingHeader } from './finding-template.js';

/** Read-only findings block. Unknown fixes or malformed records refuse a closing suggestion. */
export function findingsProjection(repository: string, now: number) {
  return githubPages(`repos/${repository}/issues?state=open&labels=finding`, z.object({ number: z.number().int().positive(), title: z.string(), body: z.string(), updated_at: z.iso.datetime(), html_url: z.url(), pull_request: z.unknown().optional() }))
    .filter(issue => !issue.pull_request).map(issue => {
      const header = findingHeader(issue.body);
      const fixes = header.fixedBy === '—' ? [] : header.fixedBy.split(', ');
      const closed = fixes.length > 0 && fixes.every(reference => {
        const match = /^(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#([1-9]\d*)$/.exec(reference);
        if (!match) return false;
        return z.object({ state: z.enum(['open', 'closed']), pull_request: z.never().optional() }).parse(github(`repos/${match[1] ?? repository}/issues/${match[2]}`)).state === 'closed';
      });
      return { number: issue.number, title: issue.title, url: issue.html_url, class: header.class, occurrences: `${header.occurrences}${header.lowerBound}`, fixes,
        suggestClosing: closed && now - Date.parse(issue.updated_at) >= 86400000 };
    });
}
