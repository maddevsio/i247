import { execFileSync } from 'node:child_process';
import { expect, vi } from 'vitest';
import * as batchCi from '../../src/ci/queue-batch-ci.js';
import * as taskVerbs from '../../src/task/task-verbs.js';
import { nativeCiEvidence } from './fixture.js';
import { add, edit, queueState } from './delivery-queue-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

/** Controlled transport around the real queue, admission, composition and bisection owners. */
export function batchQueueFixture(count = 3) {
  const temp = temporaryDirectory('batch-queue-');
  const project = queueState.config.projects.example;
  project.root = temp.path; project.delivery = { freshness: 'merge-result', batch: { max: 3 } };
  project.githubReadiness!.delivery = project.delivery;
  queueState.prepareMerge = true; queueState.advanceBase = true;
  for (let number = 1; number <= count; number++) {
    add(number);
    const head = number.toString().repeat(40);
    queueState.pulls.get(number)!.head.sha = head;
    edit(number, state => {
      state.progress!.sha = head;
      for (const decision of state.decisions) decision.sha = head;
      for (const request of state.requests) request.publication!.sha = head;
    });
  }
  const refs = new Map<string, string>(), conflicts = new Set<number>();
  const underlying = vi.mocked(execFileSync).getMockImplementation()!;
  const transport = vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command === 'git' && args?.[0] === 'merge-tree' && [...conflicts].some(pr => args.at(-1) === pr.toString().repeat(40))) throw Object.assign(new Error('conflict'), { status: 1 });
    if (command === 'git' && args?.[0] === 'push') {
      const [sha, ref] = String(args.at(-1)).split(':'); refs.set(ref, sha); return '';
    }
    if (String(args?.[1]).includes('/git/matching-refs/heads/')) return JSON.stringify([...refs].map(([ref, sha]) => ({ ref, object: { sha } })));
    return underlying(command, args, options);
  });
  const checks: number[][] = [], failures = new Set<number>();
  const check = vi.spyOn(batchCi, 'queueBatchCi').mockImplementation(async (_config, _project, candidate) => {
    checks.push(candidate.members.map(member => member.pr));
    const failure = candidate.members.some(member => failures.has(member.pr));
    const green = nativeCiEvidence();
    return { ...green, candidate_sha: candidate.merge, tested_sha: candidate.merge, status: failure ? 'failure' : 'success',
      jobs: [{ ...green.jobs[0], steps: [{ name: 'unit regression', status: 'completed', conclusion: failure ? 'failure' : 'success' }] }] };
  });
  const deliver = vi.spyOn(taskVerbs, 'runTaskVerb').mockImplementation((_config, _actor, raw, _progress, observations) => {
    const member = raw as { pr: number; issue: number };
    const batch = observations!.batch!;
    expect(batch.expectedBase).toBe(queueState.liveBase);
    const mergeCommit = 'e'.repeat(39) + member.pr;
    queueState.merged.push(member.pr); queueState.liveBase = mergeCommit;
    queueState.pulls.get(member.pr)!.merged = true; queueState.issues.get(member.issue)!.state = 'closed';
    return { verification: { status: 'matched', mergeCommit } } as ReturnType<typeof taskVerbs.runTaskVerb>;
  });
  return { temp, transport, refs, conflicts, check, checks, failures, deliver };
}
