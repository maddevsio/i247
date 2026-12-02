import { canonicalState } from '../fixtures/github-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as github from '../../src/github/graphql.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { newTaskState } from '../../src/task/metadata.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { observeReadyWork } from '../../src/sensors/flow-ready.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

afterEach(() => vi.restoreAllMocks());

const page = <T>(nodes: T[], hasNextPage = false) => ({ nodes, pageInfo: { hasNextPage } });
const result = <T>(issues: ReturnType<typeof page<T>>, active = page<{ number: number }>([])) => ({ repository: { issues, active, activeLabel: { id: 'active' } } });
const progressLabel = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
function configureManagement(config: FactoryConfig, exclusiveAssignmentAuthority?: boolean) {
  config.githubReadiness!.repository = 'team/target';
  config.githubReadiness!.issueStateLabels = progressLabel;
  config.t3 = {
    environmentId: 'sandbox',
    management: { ref: 'i247-management', params: { project: 'sandbox' }, exclusiveAssignmentAuthority },
  };
}

const issue = (number: number) => ({
  number, url: `https://github.com/team/target/issues/${number}`, body: 'Approved work', author: { id: 'trusted-author' },
  issueType: { id: 'task' }, labels: page([{ name: 'ready' }]), blockedBy: page<{id: string; number: number; url: string; state: string}>([]),
});

it('reads a single ready-labelled page without fetching PRs or CI', async () => {
  await withStartupFixture(async ({ config }) => {
    configureManagement(config, true);
    config.tasks.maxActive = 2;
    config.policy.taskReadyLabel = 'i247:ready';
    config.policy.taskWaitingLabel = 'i247:waiting';
    config.policy.taskBacklogLabel = 'i247:backlog';
    const ready = (number: number) => ({ ...issue(number), labels: page([{ name: 'i247:ready' }]) });
    const blocked = { ...ready(3), blockedBy: page([{ id: 'dep', number: 1, url: issue(1).url, state: 'OPEN' }]) };
    const backlog = { ...ready(4), labels: page([{ name: 'i247:ready' }, { name: 'i247:backlog' }]) };
    const unknown = { ...ready(5), blockedBy: page([], true) };
    const noType = { ...ready(6), issueType: null };
    const assigned = ready(9);
    assigned.body = replaceBodyState(assigned.body, { ...canonicalState(9), issue: assigned.url });
    const read = vi.spyOn(github, 'githubGraphqlRequest').mockReturnValue(result(page([
      ready(1), ready(2), blocked, backlog, unknown, noType, issue(7), ready(8), assigned,
    ], true)));
    expect(observeReadyWork(config, new Set([1, 2]))).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(observeReadyWork(config, new Set([1]))).toEqual({
      states: [[1, false], [2, true], [3, false], [4, false], [5, null], [6, false], [7, false],
        [8, true], [9, false]],
      triage: [7], complete: false, cursor: null, external: [],
    });
    expect(read).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('issues(first:20,after:$cursor,states:OPEN,labels:[$ready]'),
      { owner: 'team', name: 'target', ready: 'i247:ready', active: 'in-progress' });
    expect(read.mock.lastCall![0]).not.toMatch(/pullRequests|checkSuites/);
    expect(observeReadyWork(config, new Set([1]), { cursor: null, waiting: false, queue: true })?.skipped).toEqual([
      { issue: 6, reason: 'native issue type missing; set the GitHub issue type with i247 task-edit --type.' },
    ]);
  });
});

it('handles labels tasks and declines to infer capacity without a configured ceiling', async () => {
  await withStartupFixture(async ({ config }) => {
    configureManagement(config, true);
    delete config.tasks.maxActive;
    expect(observeReadyWork(config, new Set())).toBeNull();
    config.tasks.maxActive = 1;
    config.tasks.driver = 'labels';
    const ready = { ...issue(2), labels: page([{ name: 'ready' }, { name: 'type:Task' }]) };
    const dependent = { ...issue(3), labels: ready.labels };
    const state = newTaskState(dependent.url, dependent.body, '2026-11-30T00:00:00Z');
    state.taskFields = { blockedBy: [{ id: 'dep', number: 1, url: issue(1).url, state: 'CLOSED' }] };
    dependent.body = replaceBodyState(dependent.body, state);
    vi.spyOn(github, 'githubGraphqlRequest').mockReturnValue(result(page([issue(1), ready, dependent])));
    expect(observeReadyWork(config, new Set())).toEqual({ states: [[1, false], [2, true], [3, null]], complete: true, cursor: null, external: [] });
  });
});

it('withholds wakes when the separate occupancy index is full or incomplete', async () => {
  await withStartupFixture(async ({ config }) => {
    configureManagement(config, true);
    config.tasks.maxActive = 1;
    delete config.githubReadiness!.issueStateLabels;
    expect(observeReadyWork(config, new Set())).toBeNull();
    config.githubReadiness!.issueStateLabels = progressLabel;
    const read = vi.spyOn(github, 'githubGraphqlRequest').mockReturnValue(result(page([issue(2)]), page([{ number: 9 }])));
    expect(observeReadyWork(config, new Set())).toBeNull();
    const missing = result(page([issue(2)]));
    read.mockReturnValueOnce({ repository: { ...missing.repository, activeLabel: null } });
    expect(observeReadyWork(config, new Set())).toBeNull();
    read.mockReturnValueOnce(result(page([issue(2)]), page([], true)));
    expect(observeReadyWork(config, new Set())).toBeNull();
  });
});

it('withholds wakes when a legacy assignment can be missing from a valid empty label page', async () => {
  await withStartupFixture(async ({ config }) => {
    configureManagement(config);
    config.tasks.maxActive = 1;
    const read = vi.spyOn(github, 'githubGraphqlRequest').mockReturnValue(result(page([issue(2)])));
    expect(observeReadyWork(config, new Set())).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

it('reads one bounded page for the approved waiting label and exposes the next cursor', async () => {
  await withStartupFixture(async ({ config }) => {
    configureManagement(config, true);
    config.tasks.maxActive = 3;
    const waiting = { ...issue(8), labels: page([{ name: 'waiting' }]) };
    const issues = { nodes: [waiting], pageInfo: { hasNextPage: true, endCursor: 'next' } };
    const read = vi.spyOn(github, 'githubGraphqlRequest').mockReturnValue(result(issues, page([{ number: 2 }])));
    expect(observeReadyWork(config, new Set(), { cursor: 'current', waiting: true })).toEqual({
      states: [[8, true]], complete: false, cursor: 'next', external: [2],
    });
    expect(read.mock.lastCall?.[1]).toMatchObject({ ready: 'waiting', cursor: 'current' });
  });
});

it('keeps confirmed results on a bounded page when one trusted history times out', async () => {
  await withStartupFixture(async ({ config }) => {
    configureManagement(config, true);
    config.githubReadiness!.trustedApprovers = ['approver'];
    config.tasks.maxActive = 3;
    const checked = issue(42);
    const read = vi.spyOn(github, 'githubGraphqlRequest')
      .mockReturnValueOnce(result(page([checked, issue(43)])))
      .mockReturnValueOnce({ repository: { issue: {
        body: checked.body, lastEditedAt: null, timelineItems: {
          pageInfo: { hasPreviousPage: false, startCursor: null },
          nodes: [{ createdAt: '2026-12-01T12:00:00Z', label: { name: 'ready' }, actor: { login: 'approver' } }],
        },
      } } })
      .mockImplementationOnce(() => { throw new Error('GitHub read timed out'); });
    expect(observeReadyWork(config, new Set())).toMatchObject({
      states: [[42, true], [43, null]], unverified: [43], complete: true,
    });
    expect(read).toHaveBeenCalledTimes(3);
  });
});
