import { recordQueueAssignment } from '../../../src/runtime/management-queue-state.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate } from '../../../src/runtime/management-state.js';
import { writeFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../../src/cli/cli.js';
import * as target from '../../../src/ci/merge-result.js';
import { workflowDatabasePath } from '../../../src/config/state/workflow-migrations.js';
import * as githubProcess from '../../../src/github/process.js';
import * as github from '../../../src/pr/observation.js';
import * as decisions from '../../../src/publication/workflow-decisions.js';
import * as taskFields from '../../../src/task/delivery-verbs.js';
import * as throttle from '../../../src/throttle/runtime.js';
import { recordFixtureWorkflowCandidate, selectFixtureDecisionRoles } from '../../fixtures/onboarding/workflow-decisions.js';
import { candidateSha as head, previousSha as base } from '../../fixtures/fixture.js';
import { withStartupFixture } from '../../fixtures/onboarding/startup.js';

export const [tested, mergedCommit, tree] = ['c', 'd', 'e'].map(letter => letter.repeat(40));
const environment = 'fixture';

type Startup = Parameters<Parameters<typeof withStartupFixture>[0]>[0];
export async function prepareWorkflowDelivery({ config, path }: Startup, queued = false) {
  const contract = selectFixtureDecisionRoles(config, { issue: 878, environment, project: 'fixture', scopeLabel: 'approved' });
  config.delivery.freshness = 'merge-result';
  config.roles.dispatcher.permissions.push('delivery.execute');
  config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
  config.topology.actors = { ...config.topology.actors, implementer: { placement: 'standalone' } };
  if (queued) {
    delete config.t3!.management!.params.issue;
    config.tasks.maxActive = 2;
  }
  writeFileSync(path, stringify(config));
  const recorded = queued ? recordDeliveryQueueCandidate : recordFixtureWorkflowCandidate;
  const { assignment, candidate } = await recorded(config, path, {
    runId: 'management', issue: 878, requirements: 'approved scope', worker: { threadId: 'worker', environment },
    candidate: { pr: 17, head, repository: contract.repository },
  });
  const verified = vi.spyOn(decisions, 'checkWorkflowDeliveryAdmission').mockResolvedValue({
    review: 'review', acceptance: 'acceptance', ci: { status: 'success', base, tested, reason: 'required checks passed', run: 'ci', wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 },
  });
  vi.spyOn(taskFields, 'requireDeliveryTaskFields').mockImplementation(() => {});
  vi.spyOn(throttle, 'requireThrottle').mockImplementation(() => {});
  vi.spyOn(github, 'githubPages').mockReturnValue([]);
  const native = nativeDelivery(candidate.repository, config.githubReadiness!.bodyWriter);
  const observeTuple = vi.spyOn(target, 'observeMergeResult').mockReturnValue({ head, base, merge: tested, ref: 'main', pr: 17 });
  const output = vi.fn<(value: string) => void>();
  const invoke = (issue = '878', pr = '17', role = 'dispatcher', format = 'json') => runCli(['deliver', '--config', path, '--issue', issue, '--pr', pr,
    '--role', role, '--session', 'coordinator', '--format', format], output);
  return { native, verified, observeTuple, invoke, output, path, assignment, candidate };
}

async function recordDeliveryQueueCandidate(config: Startup['config'], path: string,
  selected: Parameters<typeof recordFixtureWorkflowCandidate>[2]) {
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: selected.runId, workflow: 'i247-management', status: 'running' }));
  const assignment = (await recordQueueAssignment(config, key, {
    parent: selected.runId, checkpoint: 'claim', issue: selected.issue,
    coordinator: { threadId: 'coordinator', environment },
  }, () => ({ requirements: selected.requirements, external: [] })))!;
  await bindWorkflowImplementer(config, key, assignment, selected.worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, selected.worker, selected.candidate);
  return { key, assignment, candidate };
}

function nativeDelivery(repository: string, login: string) {
  const state = { merged: false, closed: false, draft: false, pullClosed: false, laggingPullState: false, closeUnavailable: false, loseReply: false, actualTree: tree, viewer: login };
  const read = vi.spyOn(github, 'github').mockImplementation(endpoint => {
    if (endpoint === 'user') return { login: state.viewer };
    if (endpoint.endsWith('/pulls/17')) return {
      number: 17, draft: state.draft, state: state.merged && !state.laggingPullState || state.pullClosed ? 'closed' : 'open', merged: state.merged,
      merge_commit_sha: state.merged ? mergedCommit : tested, body: 'Closes #878',
      base: { ref: 'main', repo: { full_name: repository } },
      head: { ref: 'i247/issue-878', sha: head, repo: { full_name: repository } },
    };
    if (endpoint.endsWith('/issues/878')) return { state: state.closed ? 'closed' : 'open', body: 'Approved work' };
    if (endpoint.includes('/git/matching-refs/')) return [];
    if (endpoint.includes('/branches/')) return { protected: true, commit: { sha: head } };
    if (endpoint.endsWith(`/commits/${tested}`)) return { sha: tested, parents: [{ sha: base }], commit: { tree: { sha: tree } } };
    if (endpoint.endsWith(`/commits/${mergedCommit}`)) return { sha: mergedCommit, parents: [{ sha: base }], commit: { tree: { sha: state.actualTree } } };
    throw new Error(`Unexpected GitHub observation ${endpoint}`);
  });
  const write = vi.spyOn(githubProcess, 'githubExec').mockReset().mockImplementation((_exe, args) => {
    if (args[0] === 'pr' && args[1] === 'merge') {
      expect(args).toContain('--match-head-commit');
      expect(args).toContain(head);
      state.merged = true;
      if (state.loseReply) throw new Error('response lost after GitHub merged');
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'close') {
      if (state.closeUnavailable) throw new Error('issue closure unavailable');
      state.closed = true;
      return '';
    }
    throw new Error(`Unexpected GitHub mutation ${args.join(' ')}`);
  });
  return { state, read, write };
}

export function mutations(native: ReturnType<typeof nativeDelivery>) {
  return native.write.mock.calls.map(([, args]) => args.slice(0, 2));
}

export async function withDeliveryFixture(action: (fixture: Awaited<ReturnType<typeof prepareWorkflowDelivery>>) => Promise<void>) {
  await withStartupFixture(async config => action(await prepareWorkflowDelivery(config)));
}

type DeliveryDatabase = import('node:sqlite').DatabaseSync;
export async function withDeliveryDatabase(action: (fixture: Awaited<ReturnType<typeof prepareWorkflowDelivery>>, db: DeliveryDatabase) => Promise<void>) {
  await withStartupFixture(async fixture => {
    const delivery = await prepareWorkflowDelivery(fixture);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(fixture.config));
    try { await action(delivery, database); } finally { database.close(); }
  });
}
