import * as ci from '../../../src/ci/workflow-ci.js';
import * as receipts from '../../../src/runtime/workflow-receipts.js';
import * as admission from '../../../src/task/workflow-task-admission.js';
import * as publication from '../../../src/cli/verb-publication.js';
import * as github from '../../../src/pr/observation.js';
import { recordQueueAssignment } from '../../../src/runtime/management-queue-state.js';
import { writeT3WorkflowJournal } from '../workflow-implementation/journal.js';
import * as fs from 'node:fs';
import * as processes from 'node:child_process';
import { vi } from 'vitest';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate, type WorkflowCandidate, type WorkflowThread } from '../../../src/runtime/management-state.js';
import type { FactoryConfig } from '../../../src/config/config.js';

export function selectFixtureDecisionRoles(config: FactoryConfig, selection: { issue: number; environment: string; project: string; scopeLabel: string }) {
  const contract = config.githubReadiness!;
  contract.testFixture = true;
  contract.taskDefaults = { scopeLabel: selection.scopeLabel, outcomes: [
    { id: 'REVIEW', source: 'review', meaning: 'Independent review', next: 'Review exact candidate', requiredForDelivery: true },
    { id: 'ACCEPT', source: 'decision', meaning: 'Independent acceptance', next: 'Check approved criteria', requiredForDelivery: true },
  ] };
  contract.decisionRoles = { review: ['reviewer'], acceptance: ['acceptor'] };
  config.t3 = { environmentId: selection.environment, management: {
    ref: 'i247-management', params: { project: selection.project, issue: selection.issue, taskBase: 'main' },
  } };
  const placement = { placement: 'standalone' } as const;
  config.topology.actors = { ...config.topology.actors, reviewer: placement, acceptor: placement };
  config.roles.reviewer = { ...config.roles.dispatcher, permissions: ['review.record'] };
  config.roles.acceptor = { ...config.roles.dispatcher, permissions: ['acceptance.record'] };
  return contract;
}

export async function recordFixtureWorkflowCandidate(config: FactoryConfig, path: string,
  selected: { runId: string; issue: number; requirements: string; worker: WorkflowThread; candidate: WorkflowCandidate }) {
  const { runId, issue, requirements, worker } = selected;
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId, workflow: 'i247-management', status: 'running' }));
  const assignment = await recordWorkflowAssignment(config, key, issue, () => requirements);
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, selected.candidate);
  return { key, assignment, candidate };
}

export async function mockVerifiedDecisionRuntime(release: string, path: string, head: string) {
  const state = { marker: JSON.stringify({ sha: head }), dirty: '' };
  const { existsSync, readFileSync: read } = await vi.importActual<typeof fs>('node:fs');
  const { spawnSync: spawn } = await vi.importActual<typeof processes>('node:child_process');
  vi.spyOn(fs, 'existsSync').mockImplementation(file => file === path || existsSync(file));
  vi.spyOn(fs, 'readFileSync').mockImplementation((file, options) => file === path ? state.marker : read(file, options));
  vi.spyOn(processes, 'spawnSync').mockImplementation((command, args, options) => {
    if (options?.cwd !== release) return spawn(command, args, options);
    const stdout = Array.isArray(args) && args[0] === 'rev-parse' ? head : state.dirty;
    return { status: command === 'git' ? 0 : 1, stdout } as ReturnType<typeof processes.spawnSync>;
  });
  return state;
}

export async function recordFixtureQueuedRecovery(config: FactoryConfig, path: string, root: string,
  selection: Parameters<typeof recordFixtureWorkflowCandidate>[2]) {
  const management = config.t3!.management!;
  management.exclusiveAssignmentAuthority = true;
  delete management.params.issue;
  config.tasks.driver = 'native';
  config.tasks.maxActive = 2;
  const recorded = await recordFixtureQueuedCandidate(config, path, selection);
  vi.stubEnv('T3CODE_HOME', root);
  writeT3WorkflowJournal(root, [{
    run: { runId: 'parent', workflow: 'i247-management', parentRunId: null, status: 'waiting' },
    steps: [{ name: 'run-queued-task-878/start', kind: 'step', status: 'completed', result: 'child', threadId: null, environmentId: null }],
  }], 'parent');
  return recorded;
}

export async function recordFixtureQueuedCandidate(config: FactoryConfig, path: string,
  selection: Parameters<typeof recordFixtureWorkflowCandidate>[2]) {
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: selection.runId, workflow: 'i247-management', status: 'running' }));
  const assignment = (await recordQueueAssignment(config, key, {
    parent: selection.runId, checkpoint: 'claim', issue: selection.issue,
    coordinator: { threadId: 'coordinator', environment: 'fixture' },
  }, () => ({ requirements: selection.requirements, external: [] })))!;
  await bindWorkflowImplementer(config, key, assignment, selection.worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, selection.worker, selection.candidate);
  return { key, assignment, candidate };
}

export function mockDecisions(head: string, revision: { base: string; tested: string }, comment: string, created_at: string) {
  const currentScope = vi.spyOn(admission, 'assignWorkflowTask');
  const verifiedCi = { status: 'success' as const, reason: 'verified', ...revision, run: 'run', wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 };
  const checkCi = vi.spyOn(ci, 'checkWorkflowCi').mockResolvedValue(verifiedCi);
  vi.spyOn(github, 'verifyBodyWriter').mockImplementation(() => {});
  const verify = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ head, ...revision, verdict: 'accept', notes: '## Checked\nAll criteria passed.' });
  const notes = new Map<string, { html_url: string; created_at: string; body: string; user: { login: string } }>();
  const read = vi.spyOn(github, 'github').mockImplementation(endpoint => notes.get(endpoint));
  const publish = vi.spyOn(publication, 'publishReviewComment').mockImplementation((settings, _pr, sha, verdict, text, request, marker = 'Review') => {
    const acceptanceId = verdict === 'reject' ? 3 : 2;
    const reviewId = notes.has(`repos/${settings.repository}/issues/comments/1`) ? 4 : 1;
    const id = marker === 'Review' ? reviewId : acceptanceId;
    const url = comment + id;
    notes.set(`repos/${settings.repository}/issues/comments/${id}`, {
      html_url: url, created_at, body: publication.decisionCommentBody(sha, verdict, text, request, marker), user: { login: settings.bodyWriter },
    });
    return url;
  });
  return { currentScope, checkCi, verify, read, publish, verifiedCi };
}
