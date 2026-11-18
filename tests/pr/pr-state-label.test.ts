import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { readWorkflow } from '../../src/config/workflow.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { actors } from '../fixtures/fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as readiness from '../../src/pr/pr-status.js';
import { runCli } from '../../src/cli/cli.js';
import type { execFileSync } from 'node:child_process';
import * as stateLabels from '../../src/pr/pr-state-label.js';
import { fixtureConfigFile } from '../fixtures/fixture.js';
import * as observation from '../../src/pr/pr-observation.js';
import { writeFileSync } from 'node:fs';
import { canonicalText, githubFixture } from '../fixtures/github-fixture.js';
import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';

const execute = vi.hoisted(() => vi.fn<typeof execFileSync>());
vi.mock('node:child_process', () => ({ execFileSync: execute }));
afterEach(() => vi.restoreAllMocks());

function labeled() {
  const f = githubFixture();
  const example = loadConfig(new URL('../fixtures/factory.yaml', import.meta.url).pathname).githubReadiness!;
  example.delivery = { ...example.delivery, freshness: 'head-contains-base' };
  const config = observation.readinessForIssue(example, 8);
  const facts = observation.observePr(config, 17);
  facts.pull.draft = false;
  const rows = config.outcomes.map(row => ({ id: row.id, verdict: 'passed', requiredForDelivery: true }));
  return { f, config, facts, rows };
}

it('maps resolved current-head outcomes to one state, preserving unrelated labels and exposing drift', () => {
  const { config, facts, rows } = labeled();
  const label = () => stateLabels.prStateLabel(config, facts, rows)!;
  expect(label().state).toBe('ready-to-deliver');
  for (const behind of [2, null]) {
    facts.behind = behind; expect(label().state).toBe(behind === null ? 'in-progress' : 'needs-update');
  }
  facts.behind = 0; facts.pull.mergeable = false;
  expect(label().state).toBe('needs-update');
  facts.pull.mergeable = null;
  expect(label().state).toBe('in-progress');
  facts.pull.mergeable = true;
  facts.pull.mergeable_state = 'behind';
  expect(label().state).toBe('needs-update');
  facts.pull.mergeable_state = 'clean';
  facts.behind = 1; rows[3].verdict = 'unknown'; rows[0].verdict = 'unknown';
  expect(label().state).toBe('needs-update');
  facts.behind = 0; rows[0].verdict = 'passed';
  rows[3].verdict = 'unknown'; expect(label().state).toBe('in-acceptance');
  rows[2].verdict = 'unknown'; expect(label().state).toBe('in-review');
  rows[1].verdict = 'pending'; expect(label().state).toBe('in-progress');
  rows[3].verdict = 'failed'; expect(label().state).toBe('changes-requested');
  rows[3].verdict = 'blocked'; expect(label().state).toBe('changes-requested');
  facts.pull.draft = true; expect(label().state).toBe('in-progress');
  facts.pull.draft = false; rows[3].verdict = 'passed'; rows[0].verdict = 'unknown';
  expect(label().state).toBe('in-progress');
  rows.forEach(row => { row.verdict = 'passed'; });
  rows.push({ id: 'EXTRA', verdict: 'pending', requiredForDelivery: true });
  expect(label().state).toBe('in-progress');
  rows.at(-1)!.requiredForDelivery = false; expect(label().state).toBe('ready-to-deliver');
  facts.pull.labels = [{ name: 'bug' }, { name: 'state:in-review' }, { name: 'state:needs-update' }];
  expect(label()).toMatchObject({ drift: true, labels: ['bug', 'state:ready-to-deliver'], fix: expect.stringContaining('pr-status-update') });
  facts.pull.labels = [{ name: 'bug' }, { name: 'state:ready-to-deliver' }];
  expect(label().drift).toBe(false);
  delete config.stateLabels; expect(stateLabels.prStateLabel(config, facts, rows)).toBeUndefined();
});

it('publishes one label write without any observation and creates only on a first-use failure', () => {
  const { f, config, facts, rows } = labeled();
  const label = stateLabels.prStateLabel(config, facts, rows)!;
  const invoke = () => stateLabels.writePrStateLabel(config, 17, label);
  const process = execute; process.mockReset().mockReturnValue('{}');
  invoke();
  expect(process).toHaveBeenCalledTimes(1);
  expect(process.mock.calls[0][1]).toContain('PUT');
  expect(JSON.parse(String(process.mock.calls[0][2]!.input))).toEqual({ labels: ['state:ready-to-deliver'] });
  process.mockClear(); label.drift = false; invoke(); stateLabels.writePrStateLabel(config, 17, undefined);
  expect(process).not.toHaveBeenCalled(); label.drift = true;
  const missing = Object.assign(new Error('missing'), { stderr: 'Validation Failed' });
  process.mockImplementationOnce(() => { throw missing; }); invoke();
  expect(process.mock.calls.map(call => call[1]![3])).toEqual(['PUT', 'POST', 'PUT']);
  process.mockClear().mockImplementationOnce(() => { throw new Error('offline'); });
  expect(invoke).toThrow('offline'); expect(process).toHaveBeenCalledTimes(1);
  process.mockImplementationOnce(() => { throw missing; }).mockImplementationOnce(() => { throw new Error('creation failed'); });
  expect(invoke).toThrow('creation failed');
  f.ciSpy.mockRestore();
});

it('reuses readiness publication facts for labels and reports later drift without mutating on status', () => {
  const { config } = labeled();
  const original = execute.getMockImplementation()!;
  const labelCalls: unknown[][] = [];
  execute.mockImplementation((...args) => {
    if (args[1]?.includes('PUT')) { labelCalls.push([...args]); return '[]'; }
    return original(...args);
  });
  readiness.publishReadiness(config, 17);
  expect(labelCalls).toHaveLength(1);
  expect(readiness.prStatus(config, observation.observePr(config, 17)).stateLabel).toMatchObject({ state: 'in-progress', drift: true });
  expect(labelCalls).toHaveLength(1);
});

it('prints a project-specific existing publisher as the drift repair command in text and JSON', () => {
  const { f, config } = labeled();
  const file = fixtureConfigFile();
  f.config.githubReadiness!.stateLabels = config.stateLabels;
  f.config.workflow = readTrackedConfig('examples/factory.yaml').workflow;
  writeFileSync(file.path, JSON.stringify(f.config));
  try {
    for (const format of ['text', 'json']) {
      const lines: string[] = [];
      expect(runCli(['pr-status', '--config', file.path, '--project', 'example', '--pr', '17', '--issue', '8', '--format', format], value => lines.push(value))).toBeUndefined();
      expect(lines.join('')).toContain('i247 pr-status-update --project example --role coordinator --session <bound-session> --pr 17 --issue 8');
    }
  } finally { file.remove(); }
});

it('retains canonical results through label failure and recovers with the original publication retry', () => {
  const { f, config } = labeled();
  f.config.githubReadiness!.stateLabels = config.stateLabels;
  f.config.workflow = readTrackedConfig('examples/factory.yaml').workflow;
  f.pull.draft = false;
  const real = execute.getMockImplementation()!;
  let fail = true;
  let writes = 0;
  execute.mockImplementation((...args) => {
    if (args[1]?.includes('PUT')) {
      writes++;
      if (fail) throw Object.assign(new Error('private'), { stderr: 'HTTP 503' });
    }
    return real(...args);
  });
  const input = { command: 'task-impl', projectId: 'example', issue: 8, pr: 17, summary: 'Implemented scoped outcome' };
  const publish = () => runTaskVerb(f.config, actors.implementer, input);
  expect(publish).toThrow('GitHub temporarily unavailable');
  expect(f.state().progress?.outcomes?.[0].verdict).toBe('passed');
  expect(f.state().requests.at(-1)?.publication?.status).toBe('published');
  fail = false; publish();
  expect(f.state().requests.at(-1)?.publication?.status).toBe('published');
  expect(f.pull.labels).toEqual([{ name: 'state:ready-to-deliver' }]);
  expect(writes).toBe(2);
  publish(); expect(writes).toBe(2);
});

function fixture() {
  const f = githubFixture();
  const contract = f.config.githubReadiness!;
  contract.issueStateLabels = { 'in-progress': { name: 'working', color: 'ededed' } };
  const settings = observation.readinessForIssue(contract, 8);
  const issue = f.issues.get(8)!;
  const run = (command: string, fields = {}) => runTaskVerb(f.config, actors.coordinator, { projectId: 'example', issue: 8, command, ...fields });
  const assign = () => run('task-assign', { targetRole: 'implementer', targetSession: actors.implementer.sessionId });
  const release = () => run('task-release', { targetRole: 'implementer' });
  return { f, settings, issue, assign, release };
}

it('repairs stale membership on assign/release retries, preserves unrelated labels and advances reassignment', () => {
  const { f, settings, issue, assign, release } = fixture();
  release();
  const first = assign();
  expect(issue.labels).toEqual([{ name: 'ready' }, { name: 'working' }]);
  issue.labels = [{ name: 'ready' }];
  expect(assign().requestId).toBe(first.requestId);
  expect(issue.labels.at(-1)!.name).toBe('working');
  release();
  issue.labels.push({ name: 'working' });
  release();
  expect(issue.labels).toEqual([{ name: 'ready' }]);
  assign();
  expect(f.state().assignment!.workCycle).toBe(3);
  issue.state = 'closed';
  stateLabels.syncIssueStateLabel(settings);
  expect(issue.labels).toEqual([{ name: 'ready' }]);
  issue.state = 'open';
  const unassigned = f.state(); unassigned.assignment = null; f.setState(unassigned);
  stateLabels.syncIssueStateLabel(settings);
  issue.body = canonicalText;
  stateLabels.syncIssueStateLabel(settings);
  expect(f.state()).toBeNull();
  delete settings.issueStateLabels;
  stateLabels.syncIssueStateLabel(settings);
});

it('retains canonical assignment before first-use creation and explicit transport/readback retries', () => {
  const { f, issue, assign, release } = fixture();
  release();
  const real = execute.getMockImplementation()!;
  let failure = 'missing';
  execute.mockImplementation((...args) => {
    if (args[1]?.includes('PUT')) {
      expect(f.state().assignment!.active).toBe(true);
      if (failure === 'missing') { failure = ''; throw Object.assign(new Error('missing'), { stderr: 'Validation Failed' }); }
      if (failure === 'offline') throw new Error('offline');
      if (failure === 'readback') return '[]';
    }
    if (args[1]?.includes('POST') && String(args[1][1]).endsWith('/labels')) return '{}';
    return real(...args);
  });
  assign();
  expect(execute.mock.calls.some(call => call[1]?.includes('POST'))).toBe(true);
  issue.labels = [{ name: 'ready' }]; failure = 'offline';
  expect(assign).toThrow('offline');
  failure = 'readback';
  expect(assign).toThrow('Issue state label readback mismatch');
  failure = ''; assign();
  expect(issue.labels.at(-1)!.name).toBe('working');
});

it('emits JSON after verified release and keeps primary membership when a decision worker is released', () => {
  const { f, issue } = fixture();
  const state = f.state();
  state.decisionAssignments.push({ ...state.assignment!, id: 'review-assignment', role: 'reviewer', sessionId: 'reviewer' });
  f.setState(state);
  const file = fixtureConfigFile();
  writeFileSync(file.path, JSON.stringify(f.config));
  const output: string[] = [];
  try {
    runCli(['task-release', '--config', file.path, '--project', 'example', '--role', 'coordinator', '--session', actors.coordinator.sessionId,
      '--issue', '8', '--target-role', 'reviewer', '--format', 'json'], line => output.push(line));
    expect(JSON.parse(output.join(''))).toMatchObject({ command: 'task-release' });
    expect(issue.labels).toEqual([{ name: 'ready' }, { name: 'working' }]);
    expect(f.state().assignment!.active).toBe(true);
    expect(f.state().decisionAssignments[0].active).toBe(false);
  } finally { file.remove(); }
});

it('keeps a clean behind merge-result candidate eligible without head integration', () => {
  const { config, facts, rows } = labeled();
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  for (const behind of [null, 2]) {
    facts.behind = behind;
    facts.pull.mergeable_state = 'behind';
    expect(stateLabels.prStateLabel(config, facts, rows)!.state).toBe('ready-to-deliver');
  }
  facts.pull.mergeable = false;
  expect(stateLabels.prStateLabel(config, facts, rows)!.state).toBe('needs-update');
});

it('uses workflow edges for labels when a decision precedes CI', () => {
  const { config, facts, rows } = labeled();
  const installation = loadConfig(new URL('../../i247.yaml', import.meta.url).pathname);
  const model = readWorkflow(installation, installation)!;
  model.stages.implementation.transitions = [{ to: 'review', when: 'Result' }];
  model.stages.review.transitions = [{ to: 'ci', when: 'Approved' }];
  model.stages.ci.transitions = [{ to: 'delivery', when: 'Green' }];
  config.workflow = model;
  rows[1].verdict = 'pending'; rows[2].verdict = 'unknown';
  expect(stateLabels.prStateLabel(config, facts, rows)!.state).toBe('in-review');
  rows[2].verdict = 'passed';
  expect(stateLabels.prStateLabel(config, facts, rows)!.state).toBe('in-progress');
  rows[1].verdict = 'passed';
  expect(stateLabels.prStateLabel(config, facts, rows)!.state).toBe('ready-to-deliver');
});
