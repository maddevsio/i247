import { execFileSync } from 'node:child_process';
import { vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { queueState, root } from './delivery-queue-fixture.js';
import { nativeCiEvidence } from './fixture.js';
import { githubGraphqlInputSchema, readGithubInput } from './input/github-request.js';

export function batchTransport() {
  const project = queueState.config;
  project.delivery.queue.ciPollIntervalMs = 1;
  project.delivery = { ...project.delivery, freshness: 'merge-result', batch: { max: 3 } };
  project.githubReadiness!.delivery = project.delivery;
  queueState.prepareMerge = true; queueState.advanceBase = true;
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  const refs = new Map<string, string>();
  const runs: string[] = [];
  const displaced = new Set<number>(), retries: number[] = [];
  const failing = new Set<number>();
  let treeMismatch = false;
  const hooks: { onMerge: (pr: number) => void; onCommit: () => void; afterCommand?: (args: Parameters<typeof execFileSync>[1]) => void } = { onMerge: () => {}, onCommit: () => {} };
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command === 'git' && batchGit(args, refs, failing)) return '';
    const response = batchRead(args, refs, treeMismatch, options, displaced, retries);
    if (response !== undefined) return response;
    if (args?.[0] === 'pr' && args[1] === 'merge') {
      const parent = queueState.liveBase;
      const value = original(command, args, options);
      const pr = Number(args[2]); queueState.pulls.get(pr)!.merge_commit_sha = queueState.liveBase;
      queueState.parents.set(queueState.liveBase, parent);
      hooks.onMerge(pr);
      return value;
    }
    if (args?.[0] === 'workflow') { runs.push(String(args[1])); return ''; }
    const result = original(command, args, options);
    if (command === 'git' && args?.[0] === 'commit-tree') hooks.onCommit();
    hooks.afterCommand?.(args);
    return result;
  });
  const observed = new Set<string>();
  vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => {
    const evidence = nativeCiEvidence();
    if (request.mode !== 'head') return { ...evidence, identity: 'merge-result', candidate_sha: request.sha!, pr: String(request.pr), base_ref: project.delivery.targetBranch ?? 'main', base_sha: queueState.liveBase, tested_sha: 'c'.repeat(40) };
    const initial = !observed.has(request.sha!); observed.add(request.sha!);
    return { ...evidence, candidate_sha: request.sha!, tested_sha: request.sha!, identity: 'head', status: initial ? 'no-run' : 'success', run: initial ? null : evidence.run };
  });
  return { refs, runs, displaced, retries, failing, hooks, mismatch: () => { treeMismatch = true; }, root };
}

function batchRead(args: Parameters<typeof execFileSync>[1], refs: Map<string, string>, treeMismatch: boolean, options: Parameters<typeof execFileSync>[2], displaced: Set<number>, retries: number[]) {
    const endpoint = String(args?.[1]);
    const run = /\/actions\/runs\/(\d+)(\/rerun)?$/.exec(endpoint);
    if (run && displaced.has(Number(run[1]))) {
      if (run[2]) { retries.push(Number(run[1])); return ''; }
      return JSON.stringify({ status: 'completed', conclusion: 'cancelled' });
    }
    if (endpoint === 'graphql' && readGithubInput(options, githubGraphqlInputSchema).query.includes('behindBy}}')) return JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: queueState.liveBase }, compare: { behindBy: 0 } } } } });
    if (endpoint.includes('/git/matching-refs/heads/i247/batch/')) return JSON.stringify([...refs].map(([ref, sha]) => ({ ref, object: { sha } })));
    if (endpoint.includes('/git/ref/heads/i247/batch/')) return JSON.stringify({ object: { sha: refs.get('refs/heads/' + endpoint.split('/git/ref/heads/')[1]) } });
    if (/\/commits\/[a-f0-9]{40}$/.test(endpoint)) return JSON.stringify({ sha: endpoint.split('/').at(-1), commit: { tree: { sha: treeMismatch ? endpoint.split('/').at(-1) : 'd'.repeat(40) } }, parents: [{ sha: queueState.parents.get(endpoint.split('/').at(-1)!)?.split(' ')[0] ?? 'b'.repeat(40) }] });
}

function batchGit(args: Parameters<typeof execFileSync>[1], refs: Map<string, string>, failing: Set<number>) {
    if (args?.[0] === 'push' && String(args.at(-1)).includes('refs/heads/i247/batch/')) {
      const [sha, ref] = String(args.at(-1)).split(':');
      if (sha) refs.set(ref, sha); else refs.delete(ref);
      return true;
    }
    if (args?.[0] === 'merge-tree' && failing.has(queueState.currentPr)) throw Object.assign(new Error('Conflict'), { status: 1 });
  return false;
}

/** Layer scenario observations over the batch transport without replacing its native boundary. */
export function interceptBatchCi(transform: (snapshot: ReturnType<typeof ci.ciSnapshot>, request: Parameters<typeof ci.ciSnapshot>[1]) => ReturnType<typeof ci.ciSnapshot>) {
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => transform(observe(config, request), request));
}
