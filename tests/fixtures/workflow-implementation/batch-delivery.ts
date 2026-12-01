import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import { stringify } from 'yaml';
import * as revisions from '../../../src/ci/ci-merge-result.js';
import * as ci from '../../../src/ci/ci.js';
import { deliverAcceptedWorkflowBatch, stageAcceptedWorkflowDelivery } from '../../../src/delivery/workflow-batch.js';
import * as native from '../../../src/github/github-process.js';
import * as forge from '../../../src/pr/pr-observation.js';
import * as approvals from '../../../src/publication/workflow-decisions.js';
import { recordQueueAssignment } from '../../../src/runtime/management-queue-state.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate } from '../../../src/runtime/management-state.js';
import * as fields from '../../../src/task/task-delivery-verbs.js';
import { nativeCiEvidence } from '../fixture.js';
import { withStartupFixture } from '../onboarding/startup.js';
import { selectFixtureDecisionRoles } from '../onboarding/workflow-decisions.js';

export const sha = (digit: string) => digit.repeat(40);
const base = sha('a'), tested = sha('b'), tree = sha('c');
const coordinator = { threadId: 'coordinator', environment: 'fixture' };
export const actor = { role: 'dispatcher', sessionId: coordinator.threadId };
export const work = [1, 2, 3].map(pr => ({ pr, issue: 870 + pr, head: sha(String(pr)), prefix: sha(String(pr + 3)), merged: sha(String(pr + 6)) }));

export async function setup({ config, path }: Parameters<Parameters<typeof withStartupFixture>[0]>[0]) {
  const contract = selectFixtureDecisionRoles(config, { issue: 871, environment: coordinator.environment, project: 'fixture', scopeLabel: 'approved' });
  const management = config.t3!.management!;
  delete management.params.issue;
  management.exclusiveAssignmentAuthority = true;
  config.tasks.maxActive = work.length;
  config.delivery = { ...config.delivery, freshness: 'merge-result', batch: { max: work.length },
    queue: { ...config.delivery.queue, ciPollIntervalMs: 1 } };
  config.roles.implementer = { permissions: ['work.submit'], profile: config.roles.dispatcher.profile };
  config.roles.dispatcher.permissions.push('delivery.execute');
  config.topology.actors = { implementer: { placement: "standalone" }, ...config.topology.actors };
  const parent = 'management';
  const key = managementKey(path);
  writeFileSync(path, stringify(config));
  await recordManagementRun(config, key, () => ({ runId: parent, workflow: 'i247-management', status: 'running' }));
  const items = [];
  for (const item of work) {
    const assignment = (await recordQueueAssignment(config, key, {
      parent, issue: item.issue, checkpoint: String(item.issue), coordinator,
    }, () => ({ requirements: 'approved scope', external: [] })))!;
    const worker = { threadId: `worker-${item.issue}`, environment: coordinator.environment };
    await bindWorkflowImplementer(config, key, assignment, worker);
    const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { pr: item.pr, head: item.head, repository: contract.repository });
    items.push({ assignment, candidate, approval: { base, tested } });
  }
  return { items, repository: contract.repository, writer: contract.bodyWriter };
}

export function transport(repository: string, writer: string, stop: () => void) {
  const state = { base, ref: '', batch: '', dispatched: false, pausesAfterClose: false, ciFailed: false, draft: 0, lostMerge: 0, pushRace: '', headRace: '', protectedBase: false, lagMerge: 0, prefixes: new Map<string, string[]>() };
  const parents = new Map<string, string[]>();
  const landed = new Map<number, string>();
  const merges: number[] = [], closes: number[] = [];
  const read = vi.spyOn(forge, 'github').mockImplementation(endpoint => {
    if (endpoint === 'user') return { login: writer };
    const item = work.find(({ pr, issue }) => endpoint.endsWith(`/pulls/${pr}`) || endpoint.endsWith(`/issues/${issue}`));
    if (item) return endpoint.includes('/issues/') ? { state: closes.includes(item.issue) ? 'closed' : 'open', body: 'Approved' }
      : batchPull(item, repository, { merged: landed.get(item.pr), draft: state.draft === item.pr, lag: state.lagMerge === item.pr });
    if (endpoint.includes('/git/matching-refs/')) return state.ref && endpoint.includes('/i247/batch/') ? [{ ref: state.ref, object: { sha: state.batch } }] : [];
    if (endpoint.includes('/git/ref/heads/')) return { object: { sha: state.batch } };
    if (endpoint.endsWith('/branches/main')) return { protected: state.protectedBase, commit: { sha: state.base } };
    if (endpoint.includes('/branches/')) return { protected: true, commit: { sha: base } };
    const commit = endpoint.split('/').at(-1)!;
    return { sha: commit, commit: { tree: { sha: tree } }, parents: (state.prefixes.get(commit) ?? parents.get(commit) ?? [base]).map(sha => ({ sha })) };
  });
  const write = vi.mocked(native.githubExec).mockImplementation((_command, args) => {
    switch (args[0]) {
      case 'push': {
        const [commit, ref] = String(args.at(-1)).split(':');
        if (ref === 'refs/heads/main') {
          if (state.pushRace) state.base = state.pushRace;
          const item = leasedBatchMember(args, ref, commit, state);
          state.base = commit;
          merges.push(item.pr);
          landed.set(item.pr, commit);
          if (state.lostMerge === item.pr) throw new Error('merge response lost');
        } else {
          state.batch = commit;
          state.ref = commit ? ref : '';
        }
        break;
      }
      case 'fetch': break;
      case 'workflow':
        state.dispatched = true;
        break;
      case 'pr': {
        const item = work.find(row => row.pr === Number(args[2]))!;
        expect(args).toContain(item.head);
        if (state.headRace) throw new Error('Expected head changed');
        merges.push(item.pr);
        parents.set(item.merged, [state.base]);
        landed.set(item.pr, item.merged);
        state.base = item.merged;
        if (state.lostMerge === item.pr) throw new Error('merge response lost');
        break;
      }
      case 'issue':
        closes.push(Number(args[2]));
        if (state.pausesAfterClose) stop();
        break;
      default:
        throw new Error(`Unexpected mutation ${args.join(' ')}`);
    }
    return '';
  });
  return { state, read, write, merges, closes };
}

function leasedBatchMember(args: readonly string[], ref: string, commit: string, state: { base: string; headRace: string }) {
  if (!args.includes(`--force-with-lease=${ref}:${state.base}`)) throw new Error('stale info');
  const item = work.find(row => row.prefix === commit)!;
  const headRef = `refs/heads/i247/issue-${item.issue}`;
  expect(args).toContain('--atomic');
  if (!args.includes(`--force-with-lease=${headRef}:${state.headRace || item.head}`)) {
    throw Object.assign(new Error('Head lease rejected'), { stdout: `!\t${item.head}:${headRef}\t[rejected] (stale info)\n` });
  }
  expect(args).toContain(`${item.head}:${headRef}`);
  return item;
}

function batchPull(item: typeof work[number], repository: string, state: { merged?: string; draft: boolean; lag: boolean }) {
  return {
    number: item.pr, merged: Boolean(state.merged) && !state.lag, draft: state.draft, state: state.merged ? 'closed' : 'open',
    merge_commit_sha: state.merged ?? null, body: `Closes #${item.issue}`,
    base: { ref: 'main', repo: { full_name: repository } }, head: { sha: item.head, ref: `i247/issue-${item.issue}`, repo: { full_name: repository } },
  };
}

export function mockEvidence(state: ReturnType<typeof transport>['state']) {
  const check = { status: 'success', base, tested, reason: 'green', run: 'ci', wait: false, waitMs: 1, waitMaxMs: 1,
    timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 } as const;
  vi.spyOn(approvals, 'checkWorkflowDeliveryAdmission').mockResolvedValue({ ci: check, review: 'review', acceptance: 'acceptance' });
  vi.spyOn(approvals, 'checkWorkflowBatchApprovals').mockResolvedValue({ review: 'review', acceptance: 'acceptance' });
  vi.spyOn(ci, 'ciSnapshot').mockImplementation((_config, request) => {
    const conclusion = state.ciFailed ? 'failure' : 'success';
    return { ...nativeCiEvidence(), identity: 'head', tested_sha: request.sha!, candidate_sha: request.sha!,
      status: state.dispatched ? conclusion : 'no-run', run: state.dispatched ? nativeCiEvidence().run : null };
  });
  vi.spyOn(revisions, 'observeBaseBranch').mockImplementation(() => state.base);
  vi.spyOn(revisions, 'observeMergeResult').mockImplementation((_root, input) => ({
    head: input.sha!, base: state.base, merge: tested, ref: 'main', pr: Number(input.pr),
  }));
  vi.spyOn(fields, 'requireDeliveryTaskFields').mockImplementation(() => {});
  vi.spyOn(forge, 'githubPages').mockReturnValue([]);
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    if (args?.[0] === 'merge-tree') return tree;
    if (args?.[0] === 'commit-tree') {
      const { prefix } = work.find(item => item.head === args[5])!;
      state.prefixes.set(prefix, [String(args[3]), String(args[5])]);
      return prefix;
    }
    return '';
  });
}

type Startup = Parameters<Parameters<typeof withStartupFixture>[0]>[0];
type BatchDelivery = Startup & Awaited<ReturnType<typeof setup>> & ReturnType<typeof transport> & {
  stage: (items?: Awaited<ReturnType<typeof setup>>['items']) => Promise<void>;
  deliver: (index?: number) => ReturnType<typeof deliverAcceptedWorkflowBatch>;
};

export function withBatchDelivery(action: (fixture: BatchDelivery) => Promise<void>) {
  return withStartupFixture(async fixture => {
    const assignments = await setup(fixture);
    const { path } = fixture;
    const { items, repository, writer } = assignments;
    const effects = transport(repository, writer, vi.fn());
    mockEvidence(effects.state);
    const stage = async (selected = items) => {
      for (const item of selected) await stageAcceptedWorkflowDelivery(path, actor, item);
    };
    const deliver = (index = 0) => deliverAcceptedWorkflowBatch(path, actor, items[index]);
    await action({ ...fixture, ...assignments, ...effects, stage, deliver });
  });
}
