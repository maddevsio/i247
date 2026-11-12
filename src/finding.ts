import { VerbRefusal } from './verb-refusal.js';
import { issueWriter } from './finding-authority.js';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { githubExec } from './github-process.js';
import * as githubApi from './pr-observation.js';
import { references } from './task-template.js';
import * as findingTemplate from './finding-template.js';

export function runFinding(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void): void {
  try {
    const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'class', 'fixed-by', 'format'];
    if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || !values.config || !values.project || !values.role || !values.session || !values.title || !values['input-file']) throw new Error('finding requires config, project, trusted role/session, class, title and input-file; no extra arguments');
    const { project, readiness } = issueWriter(values, true);
    const kind = String(values.class);
    if (!project.findingClasses.includes(kind)) throw new Error('Invalid finding class');
    const title = z.string().trim().min(1).max(256).refine(value => Array.from(value).every(character => character.charCodeAt(0) >= 32), 'Title must be single-line').parse(values.title);
    const text = findingTemplate.findingText(readFileSync(String(values['input-file']), 'utf8'));
    const fixes = references(values['fixed-by'] as string | undefined, 'Fixed by');
    const repository = readiness.repository;
    const base = `repos/${repository}/issues`;
    for (const number of fixes) {
      z.object({ number: z.literal(number), pull_request: z.never().optional() }).parse(githubApi.github(`${base}/${number}`));
    }
    const candidates = githubApi.githubPages(`${base}?state=open&labels=finding`, z.object({ number: z.number().int().positive(), title: z.string(), body: z.string(), pull_request: z.unknown().optional() }))
      .filter(issue => !issue.pull_request && issue.title === title && findingTemplate.findingHeader(issue.body).class === kind);
    if (candidates.length > 1) throw new Error('Multiple matching findings; reconcile before publishing');
    const existing = candidates[0];
    githubApi.verifyBodyWriter(githubApi.readinessForIssue(readiness, 1));
    const post = (endpoint: string, payload: unknown) => JSON.parse(githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['pipe', 'pipe', 'pipe'], input: JSON.stringify(payload) })) as { number: number; html_url: string };
    let receipt;
    if (existing) {
      const header = findingTemplate.findingHeader(existing.body);
      const links = [...new Set([...header.fixedBy.split(', ').filter(link => link !== '—'), ...fixes.map(number => `#${number}`)])].join(', ') || '—';
      const body = existing.body.replace(header.row, findingTemplate.renderFindingHeader(kind, header.firstSeen, header.occurrences + 1, header.lowerBound, links));
      const endpoint = `${base}/${existing.number}`;
      if (z.object({ body: z.string() }).parse(githubApi.github(endpoint)).body !== existing.body) throw new Error('Finding changed before publication');
      githubApi.github(endpoint, { body });
      if (z.object({ body: z.string() }).parse(githubApi.github(endpoint)).body !== body) throw new Error('Finding readback mismatch; inspect before retry');
      post(`${endpoint}/comments`, { body: `Occurrence ${header.occurrences + 1}${header.lowerBound}\n\n${text}` });
      receipt = { number: existing.number, html_url: `https://github.com/${repository}/issues/${existing.number}` };
    } else {
      const body = findingTemplate.renderFindingHeader(kind, new Date().toISOString().slice(0, 10), 1, '', fixes.map(number => `#${number}`).join(', ') || '—') + `\n${text}\n`;
      receipt = post(base, { title, body, labels: ['finding'] });
    }
    write(values.format === 'json' ? `${JSON.stringify(receipt)}\n` : `finding ${existing ? 'updated' : 'created'} #${receipt.number}\n${receipt.html_url}\n`);
  } catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal(String(error));
  }
}
