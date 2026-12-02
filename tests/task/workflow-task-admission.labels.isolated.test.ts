import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/file.js';
import * as graphql from '../../src/github/graphql.js';
import * as github from '../../src/pr/observation.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { managementKey, recordManagementRun } from '../../src/runtime/management-state.js';
import { newTaskState } from '../../src/task/metadata.js';
import { admitManagementQueueIssue, observeManagementQueue } from '../../src/task/workflow-task-admission.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { writeQueueSelection } from '../fixtures/workflow-implementation/journal.js';

const owner = { threadId: 'coordinator', environment: 'fixture' };
const run = { runId: 'labels-run', workflow: 'i247-management', status: 'running' };
const step = 'queue-1-select';
const repository = 'example-org/labels-project';
const url = (issue: number) => `https://github.com/${repository}/issues/${issue}`;
const issue = (number: number, label: string, dependency?: number) => {
  let body = 'Approved documentation change.';
  if (dependency) {
    const state = newTaskState(url(number), body, '2026-12-01T00:00:00Z');
    state.taskFields = { blockedBy: [{ id: String(dependency), number: dependency, url: url(dependency), state: 'CLOSED' }] };
    body = replaceBodyState(body, state);
  }
  return { number, body, html_url: url(number), node_id: String(number), state: 'open', labels: [{ name: label }, { name: 'type:Task' }] };
};
const page = <T>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('skips open and unverified labels dependencies, then rechecks before assigning', async () => {
  await withStartupFixture(async ({ config: original, root, path }) => {
    const yaml = declarativeStartupYaml(original, { environmentId: owner.environment, ref: run.workflow, project: 'fixture' });
    yaml.setIn(['tasks', 'driver'], 'labels');
    yaml.setIn(['githubReadiness', 'repository'], repository);
    yaml.setIn(['githubReadiness', 'ciSource', 'repository'], repository);
    writeFileSync(path, String(yaml));
    const config = loadConfig(path);
    const key = managementKey(path);
    await recordManagementRun(config, key, () => run);
    const label = config.policy.taskReadyLabel;
    const typeMissing = { ...issue(881, label), labels: [{ name: label }] };
    const malformed = { ...issue(882, label), body: replaceBodyState('Approved docs.', newTaskState(url(882), 'Approved docs.', '2026-12-01T00:00:00Z')).replace('```json', '```text') };
    const issues = [issue(878, label, 9), issue(879, label, 10), issue(880, label), typeMissing, malformed, { ...issue(883, label), body: '' }];
    const read = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: {
      activeLabel: { id: 'active' }, active: page([]),
      issues: page(issues.map(row => ({ ...row, url: row.html_url, labels: page(row.labels) }))),
    } });
    let closed = false;
    let dependencyIsPull = false;
    vi.spyOn(github, 'githubPages').mockImplementation(endpoint => endpoint.includes('/comments') ? [] : [typeMissing]);
    vi.spyOn(github, 'github').mockImplementation(endpoint => {
      if (endpoint.endsWith('/issues/881')) return { ...typeMissing, title: 'Missing type', updated_at: '2026-12-01T00:00:00Z' };
      if (endpoint.endsWith('/issues/9')) return { ...issue(9, label), state: closed ? 'closed' : 'open', ...(dependencyIsPull && { pull_request: {} }) };
      if (endpoint.endsWith('/issues/10')) throw new Error('Dependency temporarily unavailable');
      return issues.find(row => endpoint.endsWith(`/issues/${row.number}`));
    });
    await expect(observeManagementQueue(path, run.runId, null)).resolves.toMatchObject({ candidates: [880], unverified: [879], skipped: [
      { issue: 881, reason: asymmetric.stringContaining('type:*') }, { issue: 882, reason: asymmetric.stringContaining('metadata is unreadable') },
      { issue: 883, reason: asymmetric.stringContaining('No valid requirements snapshot') },
    ] });
    let output = '';
    await runCli(['task-status', '--config', path, '--issue', '881', '--format', 'json'], value => { output += value; });
    expect(JSON.parse(output)).toMatchObject({ issue: 881, reason: asymmetric.stringContaining('Labels driver requires exactly one nonempty type:* label'),
      next: asymmetric.stringContaining('i247 task-edit --type') });
    expect(read.mock.lastCall?.[0]).not.toMatch(/issueType|blockedBy\(/);
    closed = true;
    dependencyIsPull = true;
    await expect(observeManagementQueue(path, run.runId, null)).resolves.toMatchObject({ candidates: [880], unverified: [878, 879] });
    dependencyIsPull = false;
    const observed = await observeManagementQueue(path, run.runId, null);
    expect(observed).toMatchObject({ candidates: [878, 880] });
    vi.stubEnv('T3CODE_HOME', root);
    writeQueueSelection(root, run, owner, step, [878]);
    const input = { parent: run.runId, step, coordinator: owner, candidates: observed.candidates, slots: observed.slots!, issue: 878 };
    closed = false;
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    closed = true;
    dependencyIsPull = true;
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    dependencyIsPull = false;
    const labels = issues[0].labels;
    issues[0].labels = [{ name: label }];
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    issues[0].labels = labels;
    await expect(admitManagementQueueIssue(path, input)).resolves.toMatchObject({ run: 'labels-run/issue-878', issue: 878 });
  });
});
