import { appendFileSync, lstatSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTION, POLICY, VERSION } from './profile.ts';
import { successful } from './process.ts';
import { countsFrom, object, passed, type Report } from './verdict.ts';

const evidenceMaxBytes = 4096;

type Binding = ReturnType<typeof binding>;

function binding(tree: string, run: string, attempt: string) {
  return { tree, action: ACTION, version: VERSION, policy: POLICY, run, attempt };
}

function matchedAttempt(data: unknown, run: string, attempt: string) {
  const row = object(data);
  return row.id === Number(run) && row.run_attempt === Number(attempt)
    && typeof row.path === 'string' && row.path.split('@', 1)[0] === '.github/workflows/check.yml'
    && row.status === 'completed' && row.conclusion === 'success';
}

function reusable(data: unknown, expected: Binding) {
  const row = object(data);
  if (Object.entries(expected).some(([key, value]) => row[key] !== value)) return undefined;
  if (typeof row.score !== 'number') return undefined;
  const report = { score: row.score, counts: countsFrom(row.counts), locations: [] };
  return passed(report) ? { ...report, run: expected.run, attempt: expected.attempt } : undefined;
}

function parseLink(link: string, repository: string) {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/([1-9]\d*)\/attempts\/([1-9]\d*)$/.exec(link);
  const [, ownerRepo, run, attempt] = match ?? [];
  return ownerRepo === repository ? [run, attempt] : [];
}

export function readReuse(tree: string, cwd: string, env: NodeJS.ProcessEnv) {
  const repository = env.GITHUB_REPOSITORY ?? '';
  const [run, attempt] = parseLink(env.HOL_DELIVERED_RUN ?? '', repository);
  if (!run || run === env.GITHUB_RUN_ID) return undefined;
  const request = { cwd, env, timeout: 15000, reason: 'previous scanner evidence lookup' };
  try {
    const attemptData: unknown = JSON.parse(successful('gh',
      ['api', `repos/${repository}/actions/runs/${run}/attempts/${attempt}`], request).toString());
    if (!matchedAttempt(attemptData, run, attempt)) return undefined;
    successful('gh', ['run', 'download', run, '--repo', repository, '--name', `i247-hol-${run}-${attempt}`, '--dir', cwd], request);
    const path = join(cwd, 'evidence.json');
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > evidenceMaxBytes) return undefined;
    return reusable(JSON.parse(readFileSync(path, 'utf8')), binding(tree, run, attempt));
  } catch { return undefined; }
}

export function record(tree: string, { score, counts }: Report, env: NodeJS.ProcessEnv) {
  const { GITHUB_OUTPUT: output, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, RUNNER_TEMP: temp } = env;
  if (!output || !run || !attempt || !temp) return;
  const directory = mkdtempSync(join(temp, 'i247-hol-evidence-'));
  const path = join(directory, 'evidence.json');
  writeFileSync(path, JSON.stringify({ ...binding(tree, run, attempt), score, counts }));
  appendFileSync(output, `evidence=${path}\n`);
}

export function verified(env: NodeJS.ProcessEnv) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, 'verified=true\n');
}
