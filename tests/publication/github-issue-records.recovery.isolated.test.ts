import { writeFileSync } from 'node:fs';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as graphql from '../../src/github/github-graphql.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { withIssueInstallation } from '../../src/publication/installation-issue-state.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { actors } from '../fixtures/fixture.js';
import { canonicalState, canonicalText, githubFixture } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it.each([false, true])('uses the requirements digest when optional history fails and honors rate limits (%s)', rateLimited => {
  const f = githubFixture();
  f.setState(canonicalState());
  const issue = f.issues.get(8)!;
  issue.body = canonicalText + '\nRevised requirement.';
  const transport = graphql.githubGraphqlRequest;
  const lookup = vi.spyOn(graphql, 'githubGraphqlRequest').mockImplementation((query, ...args) => {
    if (!query.includes('userContentEdits')) return transport(query, ...args);
    if (rateLimited) throw new GithubRateLimit('GitHub rate limit');
    throw new Error('Optional GitHub history unavailable');
  });
  try {
    const reconcile = () => updateGithubTask(f.config, actors.implementer, { projectId: 'example', issue: 8,
      expectedVersion: f.state().version, requestId: 'reconcile-after-edit', action: 'reconcile' });
    if (rateLimited) {
      expect(reconcile).toThrow('GitHub rate limit');
      expect(f.state().requests).toEqual([]);
    } else {
      expect(reconcile()).toMatchObject({ status: 'recorded' });
      expect(f.state().requirements).toMatchObject({ hash: requirements(issue.body).hash });
      expect(f.state().requirements).not.toHaveProperty('editId');
    }
  } finally { lookup.mockRestore(); }
});

it.each(['both', 'previous', 'accepted', 'neither'] as const)('maps Edited navigation to the named revision when history matches %s', matches => {
  const f = githubFixture();
  const issue = f.issues.get(8)!;
  const previous = { id: 'fixture-previous-edit', editedAt: '2026-11-10T20:00:00Z', deletedAt: null };
  const accepted = { id: 'fixture-current-edit', editedAt: '2026-11-10T20:30:00Z', deletedAt: null };
  const state = canonicalState();
  state.requirements.editId = previous.id;
  f.setState(state);
  issue.body += '\nPrecise behavior added by the author.';
  const hasPrevious = matches === 'both' || matches === 'previous';
  const hasAccepted = matches === 'both' || matches === 'accepted';
  // GitHub returns the newest edit first. The card maps the IDs independently of this order.
  const nodes = [accepted, previous].filter(edit => edit.id === accepted.id ? hasAccepted : hasPrevious);
  f.issueEdits({ lastEditedAt: accepted.editedAt, userContentEdits: { nodes } });
  updateGithubTask(f.config, actors.implementer, { projectId: 'example', issue: 8, expectedVersion: f.state().version,
    requestId: 'reconcile-known-native-edits', action: 'reconcile' });
  const comments = f.comments.get(8) as { body: string }[];
  expect(comments).toHaveLength(1);
  const { body } = comments[0];
  const visible = body.split('\n\n')[0];
  expect(visible.includes('open **Edited**')).toBe(matches !== 'neither');
  expect(visible.includes('previous revision at `' + previous.editedAt + '`')).toBe(hasPrevious);
  expect(visible.includes('accepted revision at `' + accepted.editedAt + '`')).toBe(hasAccepted);
  expect(visible.includes(previous.editedAt)).toBe(hasPrevious);
  expect(visible.includes(accepted.editedAt)).toBe(hasAccepted);
  const unavailable = {
    both: null,
    previous: 'The accepted revision could not be located in GitHub edit history.',
    accepted: 'The previous revision could not be located in GitHub edit history.',
    neither: 'The previous and accepted revisions could not be located in GitHub edit history.',
  }[matches];
  if (unavailable) expect(visible).toContain(unavailable);
  else expect(visible).not.toContain('could not be located');
  const event = parseIssueEvent(body);
  expect(event).toMatchObject({ event: 'reconciled', data: {
    from: { editId: previous.id, sha256: state.requirements.hash }, to: { sha256: requirements(issue.body).hash },
  } });
  expect(event?.data).toHaveProperty('to');
  if (hasAccepted) expect(event?.data).toHaveProperty('to.editId', accepted.id);
  else expect(event?.data).not.toHaveProperty('to.editId');
  const evidencePath = process.env.I247_RECONCILE_SAMPLE;
  if (evidencePath) writeFileSync(evidencePath + '-' + matches + '.json', JSON.stringify({ number: 8, body, event }, null, 2) + '\n');
});

it('reads the current assignment after opening the same installation again', () => {
  const f = githubFixture();
  f.issues.get(8)!.body += '\nRevised requirement.';
  const fresh = structuredClone(f.config);
  const observed = withIssueInstallation(fresh, () => updateGithubTask(fresh, actors.implementer, {
    projectId: 'example', issue: 8, expectedVersion: f.state().version, requestId: 'restart-reconcile', action: 'reconcile',
  }));
  expect(observed).toMatchObject({ status: 'recorded' });
  expect(f.state().assignment).toMatchObject({ owner: 'worker', active: true });
});

it('uses a native #1008-style dependency before and after closure with no Issue event', () => {
  const f = githubFixture();
  const upstream = f.native.add(1007);
  const downstream = f.native.add(1008);
  downstream.blockedBy.nodes.push(upstream);
  const issue = { ...f.issues.get(8)!, number: 1008, html_url: downstream.url, body: canonicalText, labels: [{ name: 'waiting' }] };
  f.issues.set(1008, issue);
  const ready = () => runTaskVerb(f.config, actors.coordinator, { projectId: f.config.id, issue: 1008, command: 'task-ready' });
  expect(() => ready()).toThrow('Open native dependencies');
  expect(f.comments.get(1008)).toBeUndefined();
  upstream.state = 'CLOSED';
  expect(ready()).toMatchObject({ result: { changed: true } });
  expect(ready()).toMatchObject({ result: { changed: false } });
  expect(f.comments.get(1008)).toBeUndefined();
  expect(issue.body).toBe(canonicalText);
});

it.each([1004, 1005])('starts a fresh assignment on the #%s pre-switch shape after an observed label repair', async number => {
  const f = githubFixture();
  const dir = temporaryDirectory('i247-switch-command-');
  onTestFinished(dir.remove);
  const path = dir.path + '/config.json';
  f.config.githubReadiness!.testFixture = true;
  f.config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
  f.config.topology.actors = { ...f.config.topology.actors, implementer: { placement: 'standalone' } };
  writeFileSync(path, JSON.stringify(f.config));
  const native = f.native.add(number);
  const legacy = '<!-- project-24-7:issue-records:v1 ' + 'a'.repeat(64) + ' -->\n' + canonicalText;
  const issue = { ...f.issues.get(8)!, html_url: native.url, number, body: legacy, labels: [{ name: 'ready' }, { name: 'in-progress' }] };
  f.issues.set(number, issue);
  const options = ['--config', path, '--issue', String(number), '--format', 'json'];
  const assign = ['task-assign', ...options, '--role', 'coordinator', '--session', actors.coordinator.sessionId,
    '--target-role', 'implementer', '--target-session', actors.implementer.sessionId];
  const start = ['task-start', ...options, '--role', 'implementer', '--session', actors.implementer.sessionId];
  expect(() => runCli(assign, () => {})).toThrow('supervisor reconciles existing ownership');
  expect(f.comments.get(number)).toBeUndefined();

  // The fixture observes the native label edit performed after the old owner and any effects are settled.
  issue.labels = issue.labels.filter(label => label.name !== 'in-progress');
  await runCli(assign, () => {});
  await runCli(start, () => {});
  const current = f.state(number);
  expect(current.assignment).toMatchObject({ active: true, workCycle: 1, sessionId: actors.implementer.sessionId });
  expect(current.execution).toMatchObject({ assignmentId: current.assignment!.id, workCycle: 1 });
  const comments = f.comments.get(number) as { body: string }[];
  expect(comments.map(comment => parseIssueEvent(comment.body)?.event)).toEqual(['assigned']);
  expect(issue.body).toBe(legacy);
});
