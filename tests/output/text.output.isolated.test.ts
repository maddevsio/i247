import { z } from 'zod';
import { afterAll } from 'vitest';
import { fixtureConfigFile } from '../fixtures/fixture.js';
const fixtureFile = fixtureConfigFile({ taskStartReceipt: true });
afterAll(fixtureFile.remove);
import { expect, it, vi, beforeEach } from 'vitest';
import * as rendering from '../../src/output/text.js';
import * as capacityOutput from '../../src/capacity/render-capacity.js';
import * as helpOutput from '../../src/output/command-help.js';
import { commandHelp } from '../../src/cli/command-catalog.js';
import * as childProcess from 'node:child_process';
import * as cli from '../../src/cli/cli.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { saveIssueFacts } from '../../src/publication/installation-issue-state.js';

import { nativeCiEvidence, configuration } from '../fixtures/fixture.js';
import { githubFixture } from '../fixtures/github-fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
beforeEach(() => {
  vi.mocked(childProcess.execFileSync).mockReset();
  const f = githubFixture();
  saveIssueFacts(f.state(), 0, readTrackedConfig(fixtureFile.path));
});

async function taskView(fixture: ReturnType<typeof githubFixture>) {
  const observer = await import('../../src/pr/observation.js');
  const settings = observer.readinessForIssue(fixture.config.githubReadiness!, 8);
  const status = (await import('../../src/task/status.js')).projectTaskStatus(settings, 8);
  const { renderTask } = await import('../../src/task/render-task-status.js');
  return { observer, settings, status, renderTask };
}


it('omits absent facts, keeps zero and false, escapes multiline text and ends with the next action', () => {
  expect(rendering.text('result', { missing: null, absent: undefined, empty: '', zero: 0, flag: false,
    nested: { reason: 'first\nsecond\rline ⏳ ⛔' }, list: ['one', { verdict: 'failed' }, null, {}], emptyList: [] }, 'read\nagain'))
    .toBe('result\nzero: 0\nflag: false\nnested.reason: first second line ⏳ ❔\nlist: one\nlist: verdict: failed\nnext: read again\n');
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
  for (const fact of ['unknown', 'last known 720s', '7d: 0% left', 'exhausted', 'credits available', 'provider_rate_limited']) expect(output).toContain(fact);
  expect(output).not.toContain('null');
});

const helpCases: { result: ReturnType<typeof commandHelp>; input: z.ZodType }[] = [];
for (const [command, role] of [['task-update', 'implementer'], ['task-decision', 'reviewer']]) {
  const result = commandHelp(configuration(), role, command, 'example', 'i247.yaml');
  helpCases.push({ result, input: z.fromJSONSchema(result.schema.input) });
}

it('keeps schemas in JSON and summarizes operation parameters in text', () => {
  for (const { result, input } of helpCases) {
    const rendered = helpOutput.renderHelp(result);
    expect(rendered.split('\n').find(line => line.startsWith('parameters:'))).toBe('parameters: config, input-file, quiet, format, text');
    const request = { 'input-file': 'request.json' };
    for (const quiet of [undefined, false, true]) {
      expect(input.safeParse(quiet === undefined ? request : { ...request, quiet }).success).toBe(true);
    }
    for (const quiet of ['true', 1]) expect(input.safeParse({ ...request, quiet }).success).toBe(false);
    expect(helpOutput.renderHelp(result)).not.toContain('$schema');
  }
  expect(helpOutput.renderHelp({ command: 'single', schema: { properties: { action: {} } }, next: 'read' })).toContain('parameters: action');
});

it('defaults all read-only public projections to text and supports both legacy text aliases', async () => {
  const base = ['--config', fixtureFile.path];
  for (const command of [
    [...base, '--issue', '8', 'task-status'], [...base, '--issue', '8', '--pr', '17', 'pr-status'],
    [...base, '--sha', 'a'.repeat(40), 'ci-status'],
    [...base, '--role', 'implementer', 'briefing'],
    [...base, '--role', 'implementer', 'command-help', 'task-update'],
  ]) {
    const outputs: string[] = [];
    for (const format of [[], ['--format', 'text'], ['--format', 'brief'], ['--format', 'markdown']]) await cli.runCli([...command, ...format], value => outputs.push(value));
    expect(new Set(outputs).size).toBe(1);
    expect(outputs[0].split('\n').some(line => line.startsWith('next:'))).toBe(true);
    expect(outputs[0]).not.toContain('null');
  }
  expect(() => cli.runCli(['context-get'], () => {})).toThrow('Unknown command');
});


it('shortens each long scalar independently, including Unicode, nested blockers and the final next action', () => {
  const long = '😀'.repeat(301);
  const shortened = '😀'.repeat(300) + '… (full: --format json)';
  const output = rendering.text(long, { reason: 'r'.repeat(300), wait: long,
    decisions: [{ verdict: 'blocked', reason: long }], publication: [{ error: long }] }, long);
  expect(output.split('\n')[0]).toBe(shortened);
  expect(output).toContain('reason: ' + 'r'.repeat(300) + '\n');
  for (const prefix of ['wait: ', 'decisions: verdict: blocked · reason: ', 'publication: error: ', 'next: ']) expect(output).toContain(prefix + shortened);
  expect(output).not.toContain('\uFFFD');
});


it('keeps PR blockers and CI diagnostics plus their next actions when their fields exceed text display limits', async () => {
  const long = 'Await independent evidence. '.repeat(200);
  const short = long.slice(0, 300) + '… (full: --format json)';
  const f = githubFixture();
  const prObservation = await import('../../src/pr/observation.js');
  const settings = prObservation.readinessForIssue(f.config.githubReadiness!, 8);
  const pr = (await import('../../src/pr/status.js')).prStatus(settings, prObservation.observePr(settings, 17));
  pr.rows[0].verdict = 'failed';
  pr.rows[0].status = '❌ failed ' + long;
  pr.rows[0].next = long;
  pr.next = long;
  const output = (await import('../../src/pr/render-pr-status.js')).renderPr(pr, null);
  expect(output).toContain('SCOPE: ❌ failed ');
  expect(output).toContain(' · next: ' + short);
  expect(output.trim().split('\n').at(-1)).toBe('next: ' + short);
  const snapshot = { ...nativeCiEvidence(), status: 'failure' as const };
  const next = (await import('../../src/ci/ci.js')).ciNext(snapshot, 'feature', '17');
  const brief = { ...(await import('../../src/ci/brief.js')).ciActionableBrief(snapshot, next), diagnostic: long, next: long };
  const ci = (await import('../../src/ci/render-ci-status.js')).renderCi({ ...snapshot, brief, next });
  expect(ci).toContain('diagnostic: ' + long);
  expect(ci.trim().split('\n').at(-1)).toBe('next: ' + short);
  expect(pr.rows[0].next).toBe(long);
  expect(brief.diagnostic).toBe(long);
});

it('renders deterministic aliases for canonical, historical and reviewer identities while JSON retains raw threads', async () => {
  const f = githubFixture();
  const state = f.state();
  const worker = 'thread:delegated-task:worker.$';
  const reviewer = 'thread:delegated-task:reviewer';
  state.assignment!.owner = 'implementer-8-c2'; state.assignment!.sessionId = worker; state.assignment!.workCycle = 2;
  state.binding!.threadId = worker;
  state.decisionAssignments.push({ ...state.assignment!, id: 'review-slot', role: 'reviewer', owner: 'reviewer-8-c2', sessionId: reviewer });
  state.assignmentHistory = [{ assignment: { ...state.assignment!, workCycle: 1, owner: 'implementer-8', sessionId: 'historical-thread' },
    binding: null, progress: null, disposition: 'stopped', reason: 'Released', reference: state.issue, at: state.updatedAt }];
  f.setState(state);
  const { observer, settings, status, renderTask: taskRenderer } = await taskView(f);
  const context = { project: 'example', config: 'i247.yaml' };
  const task = taskRenderer(status, context);
  expect(task).toContain('owner implementer-8-c2');
  expect(task).not.toContain(worker);
  expect(task).not.toContain('implementer-8-c2-8');
  const linked = taskRenderer(status, { ...context, environmentId: 'environment-id' });
  expect(linked).toContain(`thread: t3-thread://v2/environment-id/${encodeURIComponent(worker)}`);
  expect(linked.trim().split('\n').at(-1)).toMatch(/^next:/);
  expect(status.assignment!.sessionId).toBe(worker);
  const pr = (await import('../../src/pr/status.js')).prStatus(settings, observer.observePr(settings, 17));
  pr.rows[0].verdict = 'blocked';
  pr.rows[0].owner = `reviewer / ${reviewer}`; pr.next = `${worker} waits for ${reviewer}; historical-thread stopped`;
  const rendered = (await import('../../src/pr/render-pr-status.js')).renderPr(pr, state);
  for (const raw of [worker, reviewer, 'historical-thread']) expect(rendered).not.toContain(raw);
  for (const alias of ['implementer-8-c2', 'reviewer-8-c2', 'implementer-8']) expect(rendered).toContain(alias);
  expect(pr.owner).toBe('implementer-8-c2');
});

it('keeps identity aliases stable across briefing, Make defaults and verb text aliases', async () => {
  const config = configuration();
  const { startupContext, readStartupBriefing } = await import('../../src/bootstrap/bootstrap.js');
  const context = readStartupBriefing(startupContext(config, 'coordinator', 'example'));
  expect(context.threadTitles).toContain('--issue N --next-alias <role>');
  const briefing = (await import('../../src/bootstrap/render-briefing.js')).renderBriefingDetails(JSON.stringify(context));
  for (const field of ['language: en', 'artifacts: Write issues', 'taskTemplate: https://github.com/maddevsio/i247/blob/main/.github/ISSUE_TEMPLATE/task.md', 'thread_titles:', 'i247 task-assign', 'taskCreation: Create tasks only with', 'i247 task-new']) expect(briefing).toContain(field);
  for (const field of ['validation.local:', 'validation.ci:', 'validation.failure:']) expect(briefing).not.toContain(field);
  expect(context.commands.map(command => command.command)).toEqual(expect.arrayContaining(['i247 task-assign', 'i247 task-release', 'i247 deliver']));
  const outputs: string[] = [];
  const args = ['--config', fixtureFile.path, '--role', 'implementer', '--session', 'builder', '--issue', '8', 'task-start'];
  for (const format of ['text', 'brief', 'markdown']) await cli.runCli([...args, '--format', format], value => outputs.push(value));
  expect(new Set(outputs).size).toBe(1);
  expect(outputs[0]).not.toContain('builder');
  expect(outputs[0]).toContain('worker');
  const identities = (await import('../../src/bootstrap/render-agent-identity.js')).aliasText([{ role: 'implementer', workCycle: 1, owner: '', sessionId: '' }]);
  expect(identities('No known identity')).toBe('No known identity');
});

it('forwards the configured T3 environment to text links while machine output keeps binding identity', async () => {
  const temp = (await import('../fixtures/temp-directory.js')).temporaryDirectory('alias-config-');
  const fs = await import('node:fs');
  const path = `${temp.path}/factory.yaml`;
  try {
    const { config } = githubFixture();
    config.t3 = { environmentId: 'configured-env' };
    fs.writeFileSync(path, JSON.stringify(config));
    const base = ['--config', path, '--issue', '8', 'task-status'];
    const output: string[] = [];
    await cli.runCli(base, value => output.push(value));
    await cli.runCli([...base, '--format', 'json'], value => output.push(value));
    expect(output[0]).toContain('thread: t3-thread://v2/configured-env/builder');
    expect(JSON.parse(output[1]) as unknown).toHaveProperty(['assignment', 'sessionId'], 'builder');
  } finally { temp.remove(); }
});

it('does not invent a thread link for an unbound owner and renders unassigned PR metadata', async () => {
  const f = githubFixture();
  const state = f.state(); state.binding = null; f.setState(state);
  const { observer: observation, settings, status, renderTask: render } = await taskView(f);
  expect(render(status, { project: 'example', config: 'config.yaml', environmentId: 'env' })).not.toContain('thread:');
  state.assignment = null; f.setState(state);
  const unassigned = (await import('../../src/task/status.js')).projectTaskStatus(settings, 8);
  expect(render(unassigned, { project: 'example', config: 'config.yaml' })).toContain('owner Unassigned');
  const pr = (await import('../../src/pr/status.js')).prStatus(settings, observation.observePr(settings, 17));
  expect((await import('../../src/pr/render-pr-status.js')).renderPr(pr, state)).toContain('Unknown — no current canonical owner');
});

it('shows every quota window on one provider line with concise duration, reset and credit facts', () => {
  const snapshot: Parameters<typeof capacityOutput.renderCapacity>[0] = { source: 'builtin', status: 'available', reason: null, observed_at: null, freshness: 'fresh', cached: false,
    products: [{ product: 'codex', quota: { status: 'unknown', reason: null, source: null, observed_at: null, freshness: 'last_known', age_seconds: null, ordinary_usage_allowed: null,
      pools: [ { windows: [
        { window_minutes: 300, remaining_percent: 0, used_percent: 100, resets_at: '2026-11-18T06:44:31Z', state: 'exhausted' },
        { window_minutes: 7, remaining_percent: null, used_percent: null, resets_at: null, state: 'expired_window' },
        { window_minutes: null, remaining_percent: 99, used_percent: 1, resets_at: null, state: 'open' },
      ], credits: { has_credits: null, unlimited: true } },
      ...[true, false, null].map(has_credits => ({ windows: [], credits: { has_credits, unlimited: false } })) ] } }] };
  const original = JSON.stringify(snapshot);
  expect(capacityOutput.renderCapacity(snapshot)).toBe('capacity available · fresh\ncodex unknown · 5h: 0% left, exhausted, resets 11-18 06:44Z · 7m: unknown, expired · window: 99% left · credits unlimited · credits available · credits none · credits unknown · resets: unknown · last known age unknown\ngithub unknown\ngithub graphql unknown\nnext: Use advisory observations with configured role candidates; unknown capacity stays unknown. --format json for full facts.\n');
  expect(JSON.stringify(snapshot)).toBe(original);
  snapshot.products[0].quota.pools = [];
  snapshot.products[0].quota.freshness = null;
  expect(capacityOutput.renderCapacity(snapshot)).toContain('\ncodex unknown · resets: unknown · credits unknown\n');
  snapshot.github = { remaining: 123, limit: 5000, resets_at: '2026-11-11T14:33:00Z' };
  expect(capacityOutput.renderCapacity(snapshot)).toContain('github 123/5000 left · resets 14:33 UTC');
  snapshot.github = { ...snapshot.github!, reserve: 2000, status: 'low' };
  expect(capacityOutput.renderCapacity(snapshot)).toContain('UTC · low · reserve 2000');
  snapshot.github = null;
  snapshot.products = [];
  snapshot.reason = 'malformed'; snapshot.detail = 'Invalid schema';
  expect(capacityOutput.renderCapacity(snapshot)).toContain('reason: malformed\ndetail: Invalid schema\ngithub unknown\ngithub graphql unknown\nnext:');
});

it('keeps verdict distinctions and configured criterion labels without claiming unobserved task CI', async () => {
  const { verdictText } = await import('../../src/output/status-summary.js');
  const { renderPr } = await import('../../src/pr/render-pr-status.js');
  const { prStatus } = await import('../../src/pr/status.js');
  expect(['passed', 'failed', 'unknown', 'blocked', 'pending'].map(verdictText)).toEqual(['✅', '❌', '❔ missing', '❔ blocked', '❔ pending']);
  const f = githubFixture();
  const { settings: config, status, renderTask, observer } = await taskView(f);
  const before = JSON.stringify(status);
  status.advisory.overdue.state = 'unknown';
  const rendered = renderTask(status, { project: 'example', config: 'i247.yaml' });
  expect(rendered).toContain('summary: result ❔ missing · CI ❔ unobserved');
  expect(rendered).not.toContain('overdue: unknown');
  expect(JSON.stringify(status)).toBe(before);
  status.advisory.overdue = { ...status.advisory.overdue, state: 'yes', reason: 'checkpoint_due' };
  status.advisory.wait = { ...status.advisory.wait, state: 'no', reason: 'no_explicit_wait' };
  const known = renderTask(status, { project: 'example', config: 'config' });
  expect(known).toContain('advisory: overdue: yes (checkpoint_due)');
  expect(known).toContain('advisory: wait: no (no_explicit_wait)');
  status.progress = { revision: 'a'.repeat(40), timestamp: '2026-11-11T00:00:00Z', refs: [] };
  status.decisions = [{ scope: 'CUSTOM', purpose: 'review', decision: { reason: 'Needs changes', verdict: 'failed' } as NonNullable<typeof status.decisions[number]['decision']> }];
  expect(renderTask(status, { project: 'example', config: 'config' })).toContain('summary: result ❔ reported aaaaaaa (exact-head CI required) · CI ❔ unobserved · review ❌');
  expect(renderTask(status, { project: 'example', config: 'config' })).toContain('decisions: CUSTOM Needs changes');
  const pr = prStatus(config, observer.observePr(config, 17));
  const row = pr.rows[0];
  pr.rows = ['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW', 'TASK-ACCEPTANCE', 'CUSTOM'].map((id, index) => ({ ...row, id, verdict: index === 0 ? 'passed' : 'unknown' }));
  const original = JSON.stringify(pr);
  expect(renderPr(pr, null)).toContain('summary: result ✅ aaaaaaa · CI ❔ missing · review ❔ missing · acceptance ❔ missing · CUSTOM ❔ missing');
  expect(JSON.stringify(pr)).toBe(original);
});

it('renders the independent GraphQL quota beside core', () => {
  const snapshot = { source: 'builtin', status: 'available', reason: null, freshness: 'fresh', cached: false, products: [],
    observed_at: null, githubGraphql: { remaining: 4000, limit: 5000, resets_at: '2026-11-12T19:00:00Z' } } as const;
  expect(capacityOutput.renderCapacity({ ...snapshot, products: [] })).toContain('github unknown\ngithub graphql 4000/5000 left · resets 19:00 UTC');
});

it('displays a recorded native session link without synthesizing a T3 link', async () => {
  const f = githubFixture();
  const state = f.state();
  const session = { backend: 'orca', sessionId: 'orca-session-id', surface: 'chat' } as const;
  const link = 'orca-session://session/orca-session-id';
  state.binding = { session, link, reference: state.issue };
  f.setState(state);
  const { status, renderTask } = await taskView(f);
  expect(renderTask(status, { project: 'example', config: 'fixture', environmentId: 'legacy' })).toContain(`thread: ${link}`);
  expect(status.thread).toBe(link);
});
