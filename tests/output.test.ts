import { expect, it, vi, beforeEach } from 'vitest';
import * as rendering from '../src/output/text.js';
import * as capacityOutput from '../src/output/capacity.js';
import * as helpOutput from '../src/output/command-help.js';
import { commandHelp } from '../src/command-catalog.js';
import * as childProcess from 'node:child_process';
import * as cli from '../src/cli.js';

import { nativeCiEvidence, configuration } from './fixture.js';
import { githubFixture } from './github-fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
beforeEach(() => { vi.mocked(childProcess.execFileSync).mockReset(); githubFixture(); });

async function taskView(fixture: ReturnType<typeof githubFixture>) {
  const observer = await import('../src/pr-observation.js');
  const settings = observer.readinessForIssue(fixture.config.projects.sample.githubReadiness!, 8);
  const status = (await import('../src/task-status.js')).projectTaskStatus(settings, 8);
  const { renderTask } = await import('../src/output/task-status.js');
  return { observer, settings, status, renderTask };
}


it('omits absent facts, keeps zero and false, escapes multiline text and ends with the next action', () => {
  expect(rendering.text('result', { missing: null, absent: undefined, empty: '', zero: 0, flag: false,
    nested: { reason: 'first\nsecond\rline ⏳ ⛔' }, list: ['one', { verdict: 'failed' }, null, {}], emptyList: [] }, 'read\nagain'))
    .toBe('result\nzero: 0\nflag: false\nnested.reason: first second line ❔ ❔\nlist: one\nlist: verdict: failed\nnext: read again\n');
  for (const status of [{ status: 'published', next: 'review' }, { ready: true }, { ready: false }, { passed: true }, { passed: false }, {}]) {
    const output = rendering.operation('command', status);
    expect(output).not.toContain('null');
    expect(output.trim().split('\n').at(-1)).toMatch(/^next:/);
  }
});

it('renders missing, stale, exhausted and credit observations without inventing availability', () => {
  const output = capacityOutput.renderCapacity({ source: 'builtin', status: 'unknown', reason: 'stale', observed_at: null, freshness: 'stale', cached: false,
    products: [{ product: 'codex', quota: { status: 'unknown', reason: 'provider_rate_limited', source: null,
      observed_at: null, freshness: 'last_known', age_seconds: 720, ordinary_usage_allowed: false,
      pools: [{ windows: [{ window_minutes: 10080, used_percent: 100, remaining_percent: 0, resets_at: '2026-11-12T06:44:00Z', state: 'exhausted' }], credits: { has_credits: true, unlimited: false } }] } }] });
  for (const fact of ['unknown', 'last_known', 'remaining_percent: 0', 'exhausted', 'has_credits: true', 'provider_rate_limited']) expect(output).toContain(fact);
  expect(output).not.toContain('null');
});

it('keeps schemas in JSON and summarizes operation parameters in text', () => {
  for (const command of ['task-update', 'task-decision']) {
    const result = commandHelp(configuration(), command === 'task-update' ? 'implementer' : 'reviewer', command, 'sample', 'examples/factory.yaml');
    expect(helpOutput.renderHelp(result)).toContain('parameters: projectId, issue');
    expect(helpOutput.renderHelp(result)).not.toContain('$schema');
  }
  expect(helpOutput.renderHelp({ command: 'single', schema: { properties: { action: {} } }, next: 'read' })).toContain('parameters: action');
});

it('defaults all read-only public projections to text and supports both legacy text aliases', async () => {
  const base = ['--config', 'examples/factory.yaml', '--project', 'sample'];
  for (const command of [
    [...base, '--issue', '8', 'task-status'], [...base, '--issue', '8', '--pr', '17', 'pr-status'],
    [...base, '--sha', 'a'.repeat(40), 'ci-status'],
    [...base, '--role', 'implementer', 'briefing'],
    [...base, '--role', 'implementer', 'command-help', 'task-update'],
  ]) {
    const outputs: string[] = [];
    for (const format of [[], ['--format', 'text'], ['--format', 'brief'], ['--format', 'markdown']]) await cli.runCli([...command, ...format], value => outputs.push(value));
    expect(new Set(outputs).size).toBe(1);
    expect(outputs[0].trim().split('\n').at(-1)).toMatch(/^next:/);
    expect(outputs[0]).not.toContain('null');
  }
  expect(() => cli.runCli(['context-get'], () => {})).toThrow('Unknown command');
});


it('shortens each long scalar independently, including Unicode, nested blockers and the final next action', () => {
  const long = '😀'.repeat(301);
  const shortened = '😀'.repeat(300) + '… (full: FORMAT=json)';
  const output = rendering.text(long, { reason: 'r'.repeat(300), wait: long,
    decisions: [{ verdict: 'blocked', reason: long }], publication: [{ error: long }] }, long);
  expect(output.split('\n')[0]).toBe(shortened);
  expect(output).toContain('reason: ' + 'r'.repeat(300) + '\n');
  for (const prefix of ['wait: ', 'decisions: verdict: blocked · reason: ', 'publication: error: ', 'next: ']) expect(output).toContain(prefix + shortened);
  expect(output).not.toContain('\uFFFD');
});


it('keeps PR blockers and CI diagnostics plus their next actions when their fields exceed text display limits', async () => {
  const long = 'Await independent evidence. '.repeat(200);
  const short = long.slice(0, 300) + '… (full: FORMAT=json)';
  const f = githubFixture();
  const prObservation = await import('../src/pr-observation.js');
  const settings = prObservation.readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  const pr = (await import('../src/pr-status.js')).prStatus(settings, prObservation.observePr(settings, 17));
  pr.rows[0].status = '❌ failed ' + long;
  pr.rows[0].next = long;
  pr.next = long;
  const output = (await import('../src/output/pr-status.js')).renderPr(pr, null);
  expect(output).toContain('status: ❌ failed ');
  expect(output).toContain(' · next: ' + short);
  expect(output.trim().split('\n').at(-1)).toBe('next: ' + short);
  const snapshot = { ...nativeCiEvidence(), status: 'failure' as const };
  const next = (await import('../src/ci.js')).ciNext(snapshot, 'feature', '17');
  const brief = { ...(await import('../src/ci-brief.js')).ciActionableBrief(snapshot, next), diagnostic: long, next: long };
  const ci = (await import('../src/output/ci-status.js')).renderCi({ ...snapshot, brief, next });
  expect(ci).toContain('diagnostic: ' + short);
  expect(ci.trim().split('\n').at(-1)).toBe('next: ' + short);
  expect(pr.rows[0].next).toBe(long);
  expect(brief.diagnostic).toBe(long);
});

it('renders deterministic aliases for canonical, historical and reviewer identities while JSON retains raw threads', async () => {
  const f = githubFixture();
  const state = f.state();
  const worker = 'thread:delegated-task:worker.$';
  const reviewer = 'thread:delegated-task:reviewer';
  state.assignment!.owner = worker; state.assignment!.sessionId = worker; state.assignment!.workCycle = 2;
  state.binding!.threadId = worker;
  state.decisionAssignments.push({ ...state.assignment!, id: 'review-slot', role: 'reviewer', owner: reviewer, sessionId: reviewer });
  state.assignmentHistory = [{ assignment: { ...state.assignment!, workCycle: 1, owner: 'historical-thread', sessionId: 'historical-thread' },
    binding: null, progress: null, disposition: 'stopped', reason: 'Released', reference: state.issue, at: state.updatedAt }];
  f.setState(state);
  const { observer, settings, status, renderTask: taskRenderer } = await taskView(f);
  const context = { project: 'sample', config: 'examples/factory.yaml' };
  const task = taskRenderer(status, context);
  expect(task).toContain('owner implementer-8-c2');
  expect(task).not.toContain(worker);
  expect(task).not.toContain('implementer-8-c2-8');
  const linked = taskRenderer(status, { ...context, environmentId: 'environment-id' });
  expect(linked).toContain(`thread: t3-thread://v2/environment-id/${encodeURIComponent(worker)}`);
  expect(linked.trim().split('\n').at(-1)).toMatch(/^next:/);
  expect(status.assignment!.sessionId).toBe(worker);
  const pr = (await import('../src/pr-status.js')).prStatus(settings, observer.observePr(settings, 17));
  pr.rows[0].owner = `reviewer / ${reviewer}`; pr.next = `${worker} waits for ${reviewer}; historical-thread stopped`;
  const rendered = (await import('../src/output/pr-status.js')).renderPr(pr, state);
  for (const raw of [worker, reviewer, 'historical-thread']) expect(rendered).not.toContain(raw);
  for (const alias of ['implementer-8-c2', 'reviewer-8-c2', 'implementer-8']) expect(rendered).toContain(alias);
  expect(pr.owner).toBe(worker);
});

it('keeps identity aliases stable across briefing, Make defaults and verb text aliases', async () => {
  const config = configuration();
  const context = JSON.parse((await import('../src/bootstrap.js')).startupContext(config, 'coordinator', 'sample'));
  expect(context.threadTitles).toContain('task-assign alias');
  const briefing = (await import('../src/output/briefing.js')).renderBriefing(JSON.stringify(context));
  for (const field of ['language: en', 'artifacts: Write issues', 'taskTemplate: .github/ISSUE_TEMPLATE/task.md', 'thread_titles:', 'make task-assign', 'taskCreation: Create tasks only with make task-new', 'make task-new', 'validation.local: make check-fast', 'validation.ci:', 'validation.failure:']) expect(briefing).toContain(field);
  expect(context.commands.map((c: {command:string}) => c.command)).toEqual(expect.arrayContaining(['make task-assign', 'make task-release', 'make deliver']));
  const outputs: string[] = [];
  const args = ['--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'implementer', '--session', 'builder', '--issue', '8', 'task-start'];
  for (const format of ['text', 'brief', 'markdown']) await cli.runCli([...args, '--format', format], value => outputs.push(value));
  expect(new Set(outputs).size).toBe(1);
  expect(outputs[0]).not.toContain('builder');
  expect(outputs[0]).toContain('implementer-8');
  const identities = (await import('../src/output/agent-identity.js')).aliasText(8, [{ role: 'implementer', workCycle: 1, owner: '', sessionId: '' }]);
  expect(identities('No known identity')).toBe('No known identity');
});

it('forwards the configured T3 environment to text links while machine output keeps binding identity', async () => {
  const temp = (await import('./temp-directory.js')).temporaryDirectory('alias-config-');
  const fs = await import('node:fs');
  const path = `${temp.path}/factory.yaml`;
  try {
    const config = configuration(); config.t3 = { environmentId: 'configured-env' };
    fs.writeFileSync(path, JSON.stringify(config));
    const base = ['--config', path, '--project', 'sample', '--issue', '8', 'task-status'];
    const output: string[] = [];
    cli.runCli(base, value => output.push(value));
    cli.runCli([...base, '--format', 'json'], value => output.push(value));
    expect(output[0]).toContain('thread: t3-thread://v2/configured-env/builder');
    expect(JSON.parse(output[1]).assignment.sessionId).toBe('builder');
  } finally { temp.remove(); }
});

it('does not invent a thread link for an unbound owner and renders unassigned PR metadata', async () => {
  const f = githubFixture();
  const state = f.state(); state.binding = null; f.setState(state);
  const { observer: observation, settings, status, renderTask: render } = await taskView(f);
  expect(render(status, { project: 'sample', config: 'config.yaml', environmentId: 'env' })).not.toContain('thread:');
  state.assignment = null; f.setState(state);
  const unassigned = (await import('../src/task-status.js')).projectTaskStatus(settings, 8);
  expect(render(unassigned, { project: 'sample', config: 'config.yaml' })).toContain('owner Unassigned');
  const pr = (await import('../src/pr-status.js')).prStatus(settings, observation.observePr(settings, 17));
  expect((await import('../src/output/pr-status.js')).renderPr(pr, state)).toContain('Unknown — no current canonical owner');
});
