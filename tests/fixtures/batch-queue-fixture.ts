import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BatchCandidate } from '../../src/delivery/delivery-batch.js';
import * as ciOwner from '../../src/ci/ci.js';
import * as taskVerbs from '../../src/task/task-verbs.js';
import { expect, vi } from 'vitest';
import { nativeCiEvidence } from './fixture.js';
import { add, edit, queueState, run as runQueue } from './delivery-queue-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

/** Keep delivery, freshness and persistence real; control only forge/process and CI boundaries. */
export function batchQueueFixture(count = 3) {
  const temp = temporaryDirectory('batch-queue-');
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-12T00:00:00Z'));
  const project = queueState.config.projects.example;
  project.ci.precedence = 'never';
  project.deliveryQueue.ciPollIntervalMs = 1;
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
  const ci = installBatchCi(queueState.config);
  const forge = installBatchForge(ci.workflow);
  const deliver = vi.spyOn(taskVerbs, 'runTaskVerb');
  return { temp, ...forge, ...ci, deliver, run: runWithClock };
}

async function runWithClock(max?: number) {
  let settled = false;
  const pending = runQueue(max).then(value => ({ value }), error => ({ error })).finally(() => { settled = true; });
  await vi.waitUntil(() => settled, { interval: 1, timeout: 4000 });
  const result = await pending;
  if ('error' in result) throw result.error;
  return result.value;
}

function installBatchCi(config: typeof queueState.config) {
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'check\tunit regression\tError: unit regression\n' } as ReturnType<typeof spawnSync>);
  const checks: number[][] = [], failures = new Set<number>();
  const evidence = new Map<string, ReturnType<typeof ciOwner.ciSnapshot>>(), errors = new Map<string, unknown>();
  vi.mocked(ciOwner.ciSnapshot).mockImplementation((_config, request) => {
    if (errors.has(request.sha!)) throw errors.get(request.sha!);
    return evidence.get(request.sha!) ?? { ...nativeCiEvidence(), candidate_sha: request.sha!, tested_sha: request.sha!, status: 'no-run', run: null, reason: 'no_matching_run' };
  });
  const check = vi.fn(async (_config: typeof queueState.config, _project: string, candidate: BatchCandidate, ref: string): Promise<ReturnType<typeof ciOwner.ciSnapshot>> => {
    checks.push(candidate.members.map(member => member.pr));
    const failure = candidate.members.some(member => failures.has(member.pr)), green = nativeCiEvidence(), id = 41 + checks.length;
    return { ...green, candidate_sha: candidate.merge, tested_sha: candidate.merge, status: failure ? 'failure' : 'success', strategy: 'merge-result',
      run: { ...green.run, id, html_url: `https://github.com/run/${id}`, head_branch: ref, head_sha: candidate.merge, conclusion: failure ? 'failure' : 'success', event: 'workflow_dispatch' },
      jobs: [{ ...green.jobs[0], run_id: id, head_sha: candidate.merge, conclusion: failure ? 'failure' : 'success', steps: [{ name: 'unit regression', status: 'completed', conclusion: failure ? 'failure' : 'success' }] }] };
  });
  const workflow = (args: readonly string[]) => {
    const ref = args[args.indexOf('--ref') + 1];
    const project = config.projects.example;
    const candidate = JSON.parse(readFileSync(resolve(project.root, project.deliveryQueue.stateDirectory, ref.split('/').at(-1)! + '.batch'), 'utf8')) as BatchCandidate;
    expect(args).toContain(`expected_sha=${candidate.merge}`); expect(args).toContain('candidate_pr=');
    queueState.dispatches.push(candidate.merge);
    void check(config, 'example', candidate, ref).then(value => evidence.set(candidate.merge, value), error => errors.set(candidate.merge, error));
  };
  return { check, checks, failures, workflow };
}

type ForgeControls = { commitFault?: 'tree' | 'parent' | 'unavailable'; closeFailure?: number; afterMerge?: (pr: number) => void };

function installBatchForge(workflow: (args: readonly string[]) => void) {
  const controls: ForgeControls = {};
  const refs = new Map<string, string>(), conflicts = new Set<number>(), actual = new Map<string, { parents: string[]; tree: string }>(), trees = new Map<string, string>();
  const mergeTree = (parent: string, head: string) => createHash('sha1').update((actual.get(parent)?.tree ?? trees.get(parent) ?? parent) + head).digest('hex');
  const underlying = vi.mocked(execFileSync).getMockImplementation()!;
  const transport = vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] === 'workflow') { workflow(args); return ''; }
    if (command === 'git') return batchGit(args!, refs, conflicts, mergeTree, trees, () => underlying(command, args, options));
    if (String(args?.[1]).includes('/git/matching-refs/heads/')) return JSON.stringify([...refs].map(([ref, sha]) => ({ ref, object: { sha } })));
    const observed = batchCommit(String(args?.[1]), actual, trees, controls);
    if (observed !== undefined) return observed;
    if (args?.[0] === 'issue' && controls.closeFailure === Number(args[2])) { delete controls.closeFailure; throw new Error('closure outcome uncertain'); }
    if (args?.[0] === 'pr' && args[1] === 'merge') {
      const number = Number(args[2]), parent = queueState.liveBase, pull = queueState.pulls.get(number)!;
      const result = underlying(command, args, options);
      pull.merge_commit_sha = queueState.liveBase;
      actual.set(pull.merge_commit_sha, { parents: [parent, pull.head.sha], tree: mergeTree(parent, pull.head.sha) });
      controls.afterMerge?.(number);
      return result;
    }
    return underlying(command, args, options);
  });
  return { transport, refs, conflicts, controls };
}

function batchCommit(endpoint: string, actual: Map<string, { parents: string[]; tree: string }>, trees: Map<string, string>, controls: ForgeControls) {
  if (!/\/commits\/[a-f0-9]{40}$/.test(endpoint)) return;
  const sha = endpoint.split('/').at(-1)!;
  const value = actual.get(sha) ?? { parents: queueState.parents.get(sha)!.split(' '), tree: trees.get(sha)! };
  if (actual.has(sha) && controls.commitFault === 'unavailable') throw new Error('commit observation unavailable');
  const observed = { sha, parents: value.parents.map(sha => ({ sha })), commit: { tree: { sha: value.tree } } };
  if (actual.has(sha) && controls.commitFault === 'tree') observed.commit.tree.sha = 'f'.repeat(40);
  if (actual.has(sha) && controls.commitFault === 'parent') observed.parents[0].sha = 'f'.repeat(40);
  return JSON.stringify(observed);
}

function batchGit<T>(args: readonly string[], refs: Map<string, string>, conflicts: Set<number>, mergeTree: (base: string, head: string) => string, trees: Map<string, string>, action: () => T) {
  if (args[0] === 'merge-tree' && [...conflicts].some(pr => args.at(-1) === pr.toString().repeat(40))) throw Object.assign(new Error('conflict'), { status: 1 });
  if (args[0] === 'merge-tree') return mergeTree(args[3], args[4]);
  if (args[0] === 'commit-tree') { const result = action(); trees.set(String(result).trim(), args[1]); return result; }
  if (args[0] === 'push') { const [sha, ref] = String(args.at(-1)).split(':'); refs.set(ref, sha); return ''; }
  return action();
}