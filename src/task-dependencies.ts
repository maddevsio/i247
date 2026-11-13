import { defaultPolicy, taskLabelEqual } from './policy.js';
import { retirePublications, supersedePublications } from './publication-state.js';
import { readBodyState, refusePendingPublication } from './github-body.js';
import { VerbRefusal } from './verb-refusal.js';
import { githubExec as execFileSync } from './github-process.js';
import { z } from 'zod';
import { markdownLines, managedSection, maskComments } from './markdown-source.js';
import { github, githubPages, type ReadinessConfig } from './pr-observation.js';

/** Only the unmanaged header table supplies dependencies; prose and examples do not. */
export function parseDependencies(body: string): number[] | null {
  for (const name of ['metadata', 'execution']) {
    const section = managedSection(body, `<!-- project-24-7:${name}:start -->`, `<!-- project-24-7:${name}:end -->`);
    if (section) body = body.slice(0, section.start) + body.slice(section.end);
  }
  const header = markdownLines(maskComments(body)).filter(row => !row.code);
  const end = header.findIndex(row => /^\s*#{1,6}\s/.test(row.line));
  const rows = (end < 0 ? header : header.slice(0, end)).flatMap(row => {
    const match = /^\s*\|\s*(?:Depends on|Зависит от)\s*\|\s*([^|]*)\|\s*$/i.exec(row.line);
    return match ? [match[1].trim()] : [];
  });
  if (rows.length !== 1) return null;
  if (rows[0] === '—') return [];
  if (!/^#[1-9]\d*(?:[\s,]+#[1-9]\d*)*$/.test(rows[0])) return null;
  const numbers = rows[0].match(/\d+/g)!.map(Number);
  return numbers.every(Number.isSafeInteger) ? [...new Set(numbers)] : null;
}

/** Missing/malformed source remains unknown; transport failures never imply closure. */
export function observeDependencies(repository: string, body: string) {
  return dependencyFacts(repository, body, number => z.object({ number: z.literal(number), state: z.enum(['open', 'closed']) }).parse(github(`repos/${repository}/issues/${number}`)).state);
}

/** Shared dependency projection; an absent list entry stays unknown. */
export function dependencyFacts(repository: string, body: string, state: (number: number) => 'open' | 'closed' | 'unknown') {
  const numbers = parseDependencies(body);
  return { complete: numbers !== null, items: (numbers ?? []).map(number => {
    const value = state(number);
    return { number, state: value, reference: `https://github.com/${repository}/issues/${number}`, satisfied: value === 'closed' };
  }) };
}

const issueSchema = z.object({ number: z.number().int().positive(), body: z.string().nullable(), state: z.enum(['open', 'closed']), labels: z.array(z.object({ name: z.string() })) });

/** Label intent is persisted as ready before waiting is removed; explicit retries read native facts. */
export function readyTask(settings: ReadinessConfig, number: number) {
  const policy = settings.policy ?? defaultPolicy;
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const observe = () => issueSchema.extend({ number: z.literal(number) }).parse(github(endpoint));
  const issue = observe();
  if (issue.labels.some(l => taskLabelEqual(l.name, policy.taskBacklogLabel))) throw new VerbRefusal('Only supervisor may leave backlog with task-edit STATE=auto');
  const metadata = readBodyState(issue.body ?? '', `https://github.com/${settings.repository}/issues/${number}`);
  supersedePublications(settings, metadata, undefined, issue.body ?? '');
  refusePendingPublication(metadata);
  if (issue.state !== 'open') throw new VerbRefusal('Only open tasks may become ready');
  const dependencies = observeDependencies(settings.repository, issue.body ?? '');
  if (!dependencies.complete) throw new VerbRefusal('Dependencies unknown: require one valid task header');
  const open = dependencies.items.filter(item => !item.satisfied);
  if (open.length) throw new VerbRefusal(`Open dependencies: ${open.map(item => '#' + item.number).join(', ')}`);
  const retired = retirePublications(settings, number);
  const labels = issue.labels.map(label => label.name);
  const mutate = (args: string[]) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!labels.some(name => taskLabelEqual(name, policy.taskReadyLabel))) mutate([`${endpoint}/labels`, '--method', 'POST', '-f', `labels[]=${policy.taskReadyLabel}`]);
  if (!observe().labels.some(label => taskLabelEqual(label.name, policy.taskReadyLabel))) throw new Error('Ready label readback failed; retry task-ready');
  if (labels.some(name => taskLabelEqual(name, policy.taskWaitingLabel))) mutate([`${endpoint}/labels/${encodeURIComponent(policy.taskWaitingLabel)}`, '--method', 'DELETE']);
  const after = observe();
  if (after.state !== 'open' || !after.labels.some(label => taskLabelEqual(label.name, policy.taskReadyLabel)) || after.labels.some(label => taskLabelEqual(label.name, policy.taskWaitingLabel))) throw new Error('Ready transition readback failed; retry task-ready');
  return { issue: number, dependencies, changed: readinessLabelsChanged(retired, labels, policy) };
}

const promotionError = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Recompute only waiting open dependents of the verified closed issue. */
export function readyDependents(settings: ReadinessConfig) {
  const policy = settings.policy ?? defaultPolicy;
  let issues: z.infer<typeof issueSchema>[];
  try {
    issues = githubPages(`repos/${settings.repository}/issues?state=open&labels=${encodeURIComponent(policy.taskWaitingLabel)}`, issueSchema);
  } catch (error) {
    return { promoted: [], deferred: [], discoveryError: promotionError(error) };
  }
  const promoted: number[] = [];
  const deferred: { issue: number; reason: string }[] = [];
  for (const issue of issues.filter(issue => issue.state === 'open' && !issue.labels.some(label => taskLabelEqual(label.name, policy.taskBacklogLabel)) && issue.labels.some(label => taskLabelEqual(label.name, policy.taskWaitingLabel)) && parseDependencies(issue.body ?? '')?.includes(settings.issue))) {
    try {
      if (observeDependencies(settings.repository, issue.body!).items.every(item => item.satisfied)) promoted.push(readyTask(settings, issue.number).issue);
    } catch (error) {
      const reason = promotionError(error);
      const pending = /^Publication pending: requestId=([^;]+)/.exec(reason);
      deferred.push({ issue: issue.number, reason: pending ? `pending ${pending[1]}` : reason });
    }
  }
  return { promoted, deferred, discoveryError: null };
}

function readinessLabelsChanged(retired: boolean, labels: string[], policy: { taskReadyLabel: string; taskWaitingLabel: string }) {
  return retired || !labels.some(name => taskLabelEqual(name, policy.taskReadyLabel)) || labels.some(name => taskLabelEqual(name, policy.taskWaitingLabel));
}
