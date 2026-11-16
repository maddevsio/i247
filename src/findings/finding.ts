import * as findingRows from './finding-rows.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { issueWriter } from './finding-authority.js';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { githubExec } from '../github/github-process.js';
import * as githubApi from '../pr/pr-observation.js';
import { references } from '../task/task-template.js';
import * as findingTemplate from './finding-template.js';

export function runFinding(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void): void {
  try {
    const { readiness, kind, requestedRow, status, title, canonicalTitle, problem, text, fixes } = findingInput(values, positionals);
    const repository = readiness.repository;
    const base = `repos/${repository}/issues`;
    for (const number of fixes) {
      z.object({ number: z.literal(number), pull_request: z.never().optional() }).parse(githubApi.github(`${base}/${number}`));
    }
    const candidates = githubApi.githubPages(`${base}?state=all&labels=finding`, z.object({ number: z.number().int().positive(), title: z.string(), body: z.string(), pull_request: z.unknown().optional() }))
      .filter(issue => !issue.pull_request && (issue.title === title || issue.title === canonicalTitle) && findingTemplate.findingHeader(issue.body, issue.title).class === kind);
    if (candidates.length > 1) throw new Error('Multiple matching findings; reconcile before publishing');
    const existing = candidates[0];
    githubApi.verifyBodyWriter(githubApi.readinessForIssue(readiness, 1));
    const publish = (method: 'POST' | 'PATCH', endpoint: string, payload: unknown) => JSON.parse(githubExec('gh', ['api', endpoint, '--method', method, '--input', '-'], { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['pipe', 'pipe', 'pipe'], input: JSON.stringify(payload) })) as { number: number; html_url: string };
    let receipt;
    if (existing) {
      const now = new Date().toISOString();
      const body = findingRows.updateFindingRow(existing.body, requestedRow, status, problem, text, fixes.map(number => `#${number}`), now);
      const state = findingRows.findingRows(body).every(row => row.state === 'closed') ? 'closed' : 'open';
      const endpoint = `${base}/${existing.number}`;
      if (z.object({ body: z.string() }).parse(githubApi.github(endpoint)).body !== existing.body) throw new Error('Finding changed before publication');
      publish('PATCH', endpoint, {body, state});
      const readback = z.object({ body: z.string(), state: z.enum(['open', 'closed']) }).parse(githubApi.github(endpoint));
      if (readback.body !== body || readback.state !== state) throw new Error('Finding readback mismatch; inspect before retry');
      receipt = { number: existing.number, html_url: `https://github.com/${repository}/issues/${existing.number}` };
    } else {
      if (requestedRow !== undefined || status) throw new Error('ROW and STATUS require an existing finding');
      const body = findingRows.newFindingTable(findingRows.rowCell(problem), `${new Date().toISOString()}; ${findingRows.rowCell(text)}`, fixes.map(number => `#${number}`).join(', ') || '—');
      receipt = publish('POST', base, { title: canonicalTitle, body, labels: ['finding'] });
    }
    write(values.format === 'json' ? `${JSON.stringify(receipt)}\n` : `finding ${existing ? 'updated' : 'created'} #${receipt.number}\n${receipt.html_url}\n`);
  } catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal(String(error));
  }
}

function findingInput(values: Record<string, string | boolean | undefined>, positionals: string[]) {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'text', 'class', 'fixed-by', 'format', 'row', 'status', 'problem'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || !values.config || !values.project || !values.role || !values.session || !values.title) throw new Error('finding requires config, project, trusted role/session, class and title; no extra arguments');
  const { project, readiness } = issueWriter(values, 'finding.write');
  const kind = String(values.class);
  if (!project.findingClasses.includes(kind)) throw new Error('Invalid finding class');
  const requestedRow = values.row === undefined ? undefined : z.coerce.number().int().positive().safe().parse(values.row);
  const status = values.status === undefined ? undefined : z.enum(findingRows.rowStates).parse(values.status);
  const title = z.string().trim().min(1).max(256).refine(value => Array.from(value).every(character => character.charCodeAt(0) >= 32), 'Title must be single-line').parse(values.title);
  const canonicalTitle = title.startsWith('Finding [') ? title : `Finding [${kind}]: ${title}`;
  const problem = z.string().trim().min(1).parse(values.problem ?? title);
  const text = findingSource(values, requestedRow !== undefined && status !== undefined);
  const fixes = references(values['fixed-by'] as string | undefined, 'Fixed by');
  return { readiness, kind, requestedRow, status, title, canonicalTitle, problem, text, fixes };
}

function findingSource(values: Record<string, string | boolean | undefined>, statusOnly: boolean) {
  if (values.text === undefined && values['input-file'] === undefined) {
    if (statusOnly) return '';
    throw new Error('Creating a finding or appending an occurrence requires finding text; supply --text or --input-file');
  }
  return findingTemplate.findingText(values.text as string | undefined ?? readFileSync(String(values['input-file']), 'utf8'));
}
