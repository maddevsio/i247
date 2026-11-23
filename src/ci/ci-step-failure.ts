import { stripAnsiColor } from '../quality/ansi-color.js';
import { githubSpawn } from '../github/github-process.js';
import type { ciSnapshot } from './ci.js';
import { commandAccounting } from '../github/github-accounting.js';

const logPrefixColumnCount = 2;
const precedingContextLines = 2;
const followingContextLines = 3;
const diagnosticLineLimit = 30;
const diagnosticLineCharacterLimit = 500;

const tails = new WeakMap<object, Map<string, string | null>>();

/** Native job steps are visible before the workflow finishes; logs become available after the job. */
export function failedCiStep(evidence: ReturnType<typeof ciSnapshot>) {
  for (const job of evidence.jobs) {
    const step = job.steps?.find(step => step.conclusion === 'failure');
    if (step) return { job, step };
  }
  return null;
}

export function failedStepTail(evidence: ReturnType<typeof ciSnapshot>): string | null {
  const failed = failedCiStep(evidence);
  if (!failed || failed.job.status !== 'completed') return null;
  const command = commandAccounting();
  const key = JSON.stringify([evidence.repository, evidence.run!.id, evidence.run!.run_attempt, failed.job.id]);
  const cache = command ? tails.get(command) ?? new Map<string, string | null>() : new Map<string, string | null>();
  if (command) tails.set(command, cache);
  if (cache.has(key)) return cache.get(key)!;
  const tail = readStepTail(evidence, failed);
  cache.set(key, tail);
  return tail;
}

function readStepTail(evidence: ReturnType<typeof ciSnapshot>, failed: NonNullable<ReturnType<typeof failedCiStep>>) {
  const result = githubSpawn('gh', ['run', 'view', String(evidence.run!.id), '--repo', evidence.repository!, '--job', String(failed.job.id), '--log-failed'],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) return null;
  const lines = result.stdout.split('\n').filter(line => line.includes(`\t${failed.step.name}\t`));
  const content = lines.map(line => stripAnsiColor(line.split('\t').slice(logPrefixColumnCount).join('\t')));
  const selected = new Set<number>();
  content.forEach((line, index) => {
    if (/Error|error:|FAILED|✘/.test(line)) {
      for (let i = Math.max(0, index - precedingContextLines); i <= Math.min(content.length - 1, index + followingContextLines); i++) selected.add(i);
    }
  });
  const indices = selected.size ? [...selected].sort((a, b) => a - b) : content.map((_, index) => index);
  const tail = indices.slice(-diagnosticLineLimit).map(index => content[index].slice(0, diagnosticLineCharacterLimit)).join('\n').trim();
  return `${tail || 'Diagnostic unavailable'}\nJob: ${failed.job.html_url}`;
}

export function reportCiFailure(snapshot: ReturnType<typeof ciSnapshot>, progress: (message: string) => void, reported: Set<string>) {
  const failed = failedCiStep(snapshot);
  if (!failed) return;
  if (!reported.has(failed.step.name)) {
    progress(`CI failing step: ${failed.step.name}\n`);
    reported.add(failed.step.name);
  }
  if (failed.job.status !== 'completed' || reported.has(String(failed.job.id))) {
    return;
  }

  progress(`${failedStepTail(snapshot) ?? 'Failing step log unavailable'}\n`);
  reported.add(String(failed.job.id));
}
