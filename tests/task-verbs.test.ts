import { createHash } from 'node:crypto';
import { issueRequirements } from '../src/task-observation.js';
import { bindTaskCheckout } from '../src/task-checkout.js';
import { literalText } from './literal-text.js';
import { afterAll } from 'vitest';
import { fixtureConfigFile } from './fixture.js';
const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);
import { commandReceipt } from '../src/command-receipt.js';
import * as githubProcess from '../src/github-process.js';
import * as ciBrief from '../src/ci-brief.js';
import { recordGithubDecision } from '../src/github-update.js';
import { dependencyHeader as header } from './dependency-fixture.js';
import { VerbRefusal } from '../src/verb-refusal.js';
import { publishReviewComment } from '../src/verb-publication.js';
import { projectTaskStatus } from '../src/task-status.js';
import { observePr, readinessForIssue } from '../src/pr-observation.js';
import { prCheck, prStatus } from '../src/pr-status.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runCli } from '../src/cli.js';
import { temporaryDirectory } from './temp-directory.js';
import * as child from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { bulkLabels, labelSettings } from './pr-label-fixture.js';
import { runTaskVerb } from '../src/task-verbs.js';
import { githubFixture, canonicalState } from './github-fixture.js';
import { configuration, actors, candidateSha, previousSha, nativeCiEvidence } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let comments: { html_url: string; body: string; user: { login: string } }[];
let uncertain = '';
let readback = true;
let branchExists = true;
function run(command: string, fields = {}, actor = actors.implementer) {
  return runTaskVerb(f.config, actor, { command, projectId: 'sample', issue: 8, ...fields });
}
const assign = (role = 'reviewer', session = role) => run('task-assign', { targetRole: role, targetSession: session }, actors.coordinator);
const review = (verdict = 'approve') => run('review', { pr: 17, verdict, notes: 'Independent evidence' }, actors.reviewer);
const mergeCalls = () => vi.mocked(child.execFileSync).mock.calls.filter(c => c[1]?.[0] === 'pr');
function recoverDelivery(failure: string, reason: string) {
  uncertain = failure;
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow(reason);
  uncertain = '';
  return run('deliver', { pr: 17 }, actors.coordinator);
}
beforeEach(() => {
  vi.spyOn(githubProcess, 'githubCore').mockReturnValue(null);
  vi.mocked(child.execFileSync).mockReset();
  f = githubFixture();
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push(
    { id: 'REVIEW', meaning: 'Independent review', source: 'review', next: 'Review candidate', requiredForDelivery: false },
    { id: 'ACCEPTANCE', meaning: 'Independent acceptance', source: 'decision', next: 'Accept candidate', requiredForDelivery: false },
  );
  comments = []; uncertain = ''; readback = true; branchExists = true;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.includes('/branches/')) {
      if (!branchExists) throw Object.assign(new Error('Not found'), { stderr: 'gh: Not Found (HTTP 404)' });
      return JSON.stringify({ protected: false, commit: { sha: candidateSha } });
    }
    if (endpoint.includes('/git/refs/heads/')) { branchExists = false; return ''; }
    if (args?.[0] === 'pr') {
      f.pull.merged = uncertain !== 'unmerged';
      if (uncertain === 'changed') f.pull.head.sha = previousSha;
      if (uncertain === 'merge') throw new Error('Merge outcome uncertain');
      return '';
    }
    if (args?.[0] === 'issue') { if (uncertain !== 'closure') f.issues.get(8)!.state = 'closed'; return ''; }
    if (String(args?.[1]).includes('/issues/17/comments')) {
      if (args?.includes('POST')) {
        const inFlight = f.state().requests.findLast(receipt => receipt.command?.verb === 'review' || receipt.command?.verb === 'decide');
        if (inFlight) expect(inFlight.command).toMatchObject({ finishedAt: null, exit: null });
        comments.push({ html_url: `https://github.com/maddevsio/project-24-7/pull/17#issuecomment-${comments.length + 1}`, body: JSON.parse(String((options as { input: string }).input)).body, user: { login: 'blitz-1306' } });
        if (uncertain === 'comment') throw new Error('Comment outcome uncertain');
      }
      return JSON.stringify(readback ? comments : []);
    }
    return transport(command, args, options);
  });
});

it.each(['pending', 'published'])('refuses the second writer during the result %s window before any write', status => {
  assign();
  let observed = false;
  f.afterWrite(endpoint => {
    if (observed || !endpoint.endsWith('/issues/8')) return;
    const receipt = f.state().requests.find(r => r.command?.verb === 'task-result');
    if (receipt?.publication?.status !== status || receipt.command!.finishedAt !== null) return;
    observed = true;
    const before = f.calls.filter(c => c.patch).length;
    expect(() => review()).toThrow(`wait for implementer-8 task-result ${receipt.id} to finish since`);
    expect(f.calls.filter(c => c.patch)).toHaveLength(before);
    expect(comments).toHaveLength(0);
    expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).commands.find(r => r.requestId === receipt.id)).toMatchObject({ finishedAt: null });
  });
  run('task-result', { pr: 17, summary: 'Done' });
  expect(observed).toBe(true);
  f.afterWrite();
  review();
  expect(comments).toHaveLength(1);
});

it('runs the synthetic issue → assign → start → result → review → deliver route with durable retries', () => {
  f.config.projects.sample.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
  f.config.projects.sample.githubReadiness!.taskDefaults = configuration().projects.sample.githubReadiness!.taskDefaults;
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes = f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source !== 'decision');
  expect(f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.map(row => row.source)).toEqual(['result', 'ci', 'review']);
  const state = canonicalState(); state.assignment = null; state.binding = null; f.setState(state);
  const assignment = assign('implementer', actors.implementer.sessionId);
  expect(assign('implementer', actors.implementer.sessionId).requestId).toBe(assignment.requestId);
  run('task-start'); run('task-start');
  expect(bindTaskCheckout).toHaveBeenCalledWith('maddevsio/project-24-7', 8, f.state().assignment!.id, actors.implementer, undefined, undefined);
  const result = run('task-result', { pr: 17, summary: 'Verified implementation' });
  expect(f.state().progress?.evidence).toContain('https://github.com/run/42');
  f.checks[0].conclusion = 'failure';
  expect(run('task-result', { pr: 17, summary: 'Verified implementation' }).requestId).toBe(result.requestId);
  expect(f.state().progress?.evidence).toContain('https://github.com/run/42');
  f.checks[0].conclusion = 'success';
  assign(); assign();
  const decision = review(); review();
  expect(f.state().decisions).toHaveLength(1);
  expect(comments).toHaveLength(1);
  expect(comments[0].body.split('\n')[0]).toBe(`Review: APPROVE @ ${candidateSha}`);
  expect(decision.requestId).toBe(f.state().decisions[0].id);
  f.pull.draft = false;
  f.issues.get(11)!.body = '| Depends on | #8 |';
  f.issues.get(11)!.labels = [{ name: 'waiting' }];
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true, closed: true, promoted: [11] });
  expect(f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  expect(branchExists).toBe(false);
  expect(vi.mocked(child.execFileSync).mock.calls.find(c => c[1]?.[0] === 'pr')![1]).not.toContain('--delete-branch');
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true });
  expect(mergeCalls()).toHaveLength(1);
});

it('retains progress across publication failure and resumes the same command after restart', () => {
  run('task-start');
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Outage'); });
  expect(() => run('task-result', { pr: 17, summary: 'Done' })).toThrow('Publication pending');
  const id = f.state().requests.at(-1)!.id;
  f.hook();
  expect(run('task-result', { pr: 17, summary: 'Done' }).requestId).toBe(id);
  expect(f.state().requests).toHaveLength(2);
});

it('recovers an uncertain comment POST by reading back and writes CHANGES canonically', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign(); uncertain = 'comment';
  expect(() => review('changes')).toThrow('uncertain');
  const started = f.state().requests.findLast(r => r.command?.verb === 'review')!;
  expect(started.command).toMatchObject({ finishedAt: null, exit: null });
  expect(f.state().decisions).toHaveLength(1);
  uncertain = '';
  review('changes');
  expect(f.state().requests.find(r => r.id === started.id)!.command).toMatchObject({ startedAt: started.command!.startedAt, finishedAt: expect.any(String), exit: 0 });
  expect(comments).toHaveLength(1);
  expect(comments[0].body).toContain(`Review: CHANGES @ ${candidateSha}`);
  expect(f.state().decisions[0].verdict).toBe('failed');
  expect(() => review('invalid')).toThrow();
});

it('requires comment readback and rejects a head change between decision and comment', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign(); readback = false;
  expect(() => review()).toThrow('comment readback');
  readback = true; review();
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.pull.head.sha = previousSha; });
  expect(() => run('review', { pr: 17, verdict: 'changes', notes: 'New finding' }, actors.reviewer)).toThrow(/candidate changed|Confirmed candidate|Publication pending/);
});

it('releases primary and decision ownership and assigns fresh identities without changing storage', () => {
  assign();
  const release = () => run('task-release', { targetRole: 'reviewer' }, actors.coordinator);
  const first = release(); expect(release().requestId).toBe(first.requestId);
  const old = f.state().decisionAssignments[0].id;
  assign(); expect(f.state().decisionAssignments[1].id).not.toBe(old);
  run('task-start');
  run('task-release', { targetRole: 'implementer' }, actors.coordinator);
  expect(() => run('task-start')).toThrow('owned');
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow(VerbRefusal);
  assign('implementer', actors.implementer.sessionId);
  expect(f.state().assignment?.workCycle).toBe(2);
  expect(f.state().schemaVersion).toBe(1);
});

it('enforces roles, ownership, configured contracts, response identity and unambiguous releases', () => {
  expect(() => assign('reviewer', actors.implementer.sessionId)).toThrow('independent');
  expect(() => run('task-start', {}, actors.coordinator)).toThrow('Forbidden');
  expect(() => run('task-start', {}, { ...actors.implementer, sessionId: 'foreign' })).toThrow('owned');
  for (const command of ['task-assign', 'task-release', 'deliver']) {
    const fields = command === 'deliver' ? { pr: 17 } : { targetRole: 'implementer', ...(command === 'task-assign' ? { targetSession: 'other' } : {}) };
    expect(() => run(command, fields)).toThrow(VerbRefusal);
  }
  expect(() => run('review', { pr: 17, verdict: 'approve', notes: 'Own review' })).toThrow('Forbidden');
  expect(() => review()).toThrow('owned');
  expect(() => run('task-release', { targetRole: 'missing' }, actors.coordinator)).toThrow('Exactly one');
  f.pull.number = 99;
  expect(() => run('task-result', { pr: 17, summary: 'Done' })).toThrow('another PR');
  f.issues.get(8)!.number = 99;
  expect(() => run('task-start')).toThrow('another issue');
  delete f.config.projects.sample.githubReadiness;
  expect(() => run('task-start')).toThrow('BODY contract');
});

it('handles absent metadata, result without green CI and coordinator decision role assignment', () => {
  f.issues.get(8)!.body = '## New task\n';
  assign('implementer', actors.implementer.sessionId);
  expect(() => assign('acceptor')).toThrow('Current task-result');
  run('task-result', { pr: 17, summary: 'Initial result' }); assign(); review(); assign('acceptor');
  expect(f.state().decisionAssignments.at(-1)!.role).toBe('acceptor');
  f.checks[0].conclusion = 'failure';
  run('task-result', { pr: 17, summary: 'Implemented, CI needs investigation' });
  expect(f.state().progress?.evidence).toHaveLength(1);
});

it('blocks delivery before readiness and recovers merge/closure failures without a duplicate merge', () => {
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow(VerbRefusal);
  run('task-result', { pr: 17, summary: 'Done' });
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('open, ready');
  f.pull.draft = false;
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Fix CI', requiredForDelivery: true });
  f.checks[0].conclusion = 'failure';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow(VerbRefusal);
  f.checks[0].conclusion = 'success';
  expect(recoverDelivery('merge', 'uncertain')).toMatchObject({ merged: true, closed: true });
});

it('derives stable aliases, advances aliases with the cycle and derives configured thread links', () => {
  f.config.t3 = { environmentId: 'test-env' };
  run('task-release', { targetRole: 'implementer' }, actors.coordinator);
  const second = assign('implementer', actors.implementer.sessionId);
  expect(second).toMatchObject({ alias: 'implementer-8-c2', next: 'Title the assigned thread: implementer-8-c2' });
  expect(assign('implementer', actors.implementer.sessionId)).toMatchObject({ alias: 'implementer-8-c2', requestId: second.requestId });
  expect(f.state().binding?.link).toBe('t3-thread://v2/test-env/builder');
  expect(run('task-start')).toMatchObject({ alias: 'implementer-8-c2' });
  expect(assign()).toMatchObject({ alias: 'reviewer-8-c2' });
  delete f.config.projects.sample.githubReadiness!.decisionRoles;
  expect(() => assign('unknown-role')).toThrow('no duplicate ownership');
});

const args = ['--config', fixtureFile.path, '--project', 'sample', '--role', 'implementer', '--session', 'builder', '--issue', '8'];

it('dispatches meaning-only CLI verbs with one next line and machine JSON', () => {
  const output: string[] = [];
  runCli([...args, '--checkout', '/worker/worktree', 'task-start'], value => output.push(value));
  expect(bindTaskCheckout).toHaveBeenLastCalledWith('maddevsio/project-24-7', 8, f.state().assignment!.id, actors.implementer, '/worker/worktree', undefined);
  expect(output[0]).toMatch(/^next: [^\n]+\n$/);
  runCli([...args, '--format', 'json', 'task-start'], value => output.push(value));
  expect(JSON.parse(output[1])).toMatchObject({ command: 'task-start', requestId: expect.stringContaining('verb-') });
});

it('prints the derived assignment title through the trusted coordinator CLI and reuses it on retry', () => {
  const coordinator = [...args]; coordinator[5] = actors.coordinator.role; coordinator[7] = actors.coordinator.sessionId;
  const command = [...coordinator, '--target-role', 'reviewer', '--target-session', 'independent-cli-thread', 'task-assign'];
  const output: string[] = [];
  const write = (value: string) => output.push(value);
  runCli(command, write);
  runCli(command, write);
  runCli([...command, '--format', 'json'], write);
  expect(output.slice(0, 2)).toEqual(['next: Title the assigned thread: reviewer-8\n', 'next: Title the assigned thread: reviewer-8\n']);
  const recorded = f.state().decisionAssignments;
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toMatchObject({ owner: 'reviewer-8', role: 'reviewer', sessionId: 'independent-cli-thread', workCycle: 1 });
  expect(JSON.parse(output[2])).toMatchObject({ command: 'task-assign', alias: 'reviewer-8', requestId: recorded[0].id });
  expect(output[0]).not.toContain('independent-cli-thread');
});

it('reads notes and maps meaning arguments, rejecting malformed selectors and extra identity fields', () => {
  const directory = temporaryDirectory('verb-notes-');
  const notes = path.join(directory.path, 'notes.txt'); fs.writeFileSync(notes, 'Independent findings');
  const reviewer = [...args]; reviewer[5] = 'reviewer'; reviewer[7] = 'reviewer';
  expect(() => runCli([...reviewer, '--pr', '17', '--verdict', 'approve', '--notes', notes, 'review'], () => {})).toThrow('owned');
  runCli([...args, '--checkout', '/worker/result', '--pr', '17', '--summary', 'Result', 'task-result'], value => expect(value).toMatch(/^next:/));
  expect(bindTaskCheckout).toHaveBeenLastCalledWith('maddevsio/project-24-7', 8, f.state().assignment!.id, actors.implementer, '/worker/result', undefined);
  for (const extra of [[], ['--db', 'forbidden'], ['--summary', 'irrelevant']]) {
    const selected = extra.length ? args : args.slice(0, -2);
    expect(() => runCli([...selected, ...extra, 'task-start'], () => {})).toThrow('Verb requires');
  }
  expect(() => runCli([...args, 'task-start', 'extra'], () => {})).toThrow('Verb requires');
  for (const value of ['0', '-1', '1.5', 'abc']) expect(() => runCli([...args.slice(0, -2), `--issue=${value}`, 'task-start'], () => {})).toThrow('positive integer');
  expect(() => runCli([...args, '--format', 'xml', 'task-start'], () => {})).toThrow('format');
  expect(() => runCli([...args, '--target-role', 'reviewer', '--target-session', 'reviewer', 'task-assign'], () => {})).toThrow(VerbRefusal);
  expect(() => runCli([...args, '--target-role', 'reviewer', 'task-release'], () => {})).toThrow(VerbRefusal);
  expect(() => runCli([...args, '--pr', '17', 'deliver'], () => {})).toThrow(VerbRefusal);
  directory.remove();
});


it('rejects unknown projects and absent assignments without manufacturing identity', () => {
  expect(() => runTaskVerb(f.config, actors.implementer, { command: 'task-start', projectId: 'constructor', issue: 8 })).toThrow('BODY contract');
  f.issues.get(8)!.body = '## New task\n';
  expect(() => review()).toThrow('owned');
  expect(() => assign()).toThrow('Active primary');
  expect(() => run('task-release', { targetRole: 'implementer' }, actors.coordinator)).toThrow('Exactly one');
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow(VerbRefusal);
});

it('rejects stale review publication and verifies each external delivery readback', () => {
  const settings = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  expect(() => publishReviewComment(settings, 17, previousSha, 'approve', 'Notes', 'receipt')).toThrow('candidate changed');
  run('task-result', { pr: 17, summary: 'Done' });
  f.pull.draft = false;
  f.pull.state = 'closed';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('open, ready');
  f.pull.state = 'open'; uncertain = 'unmerged';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Merge readback');
  uncertain = 'changed';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Merge readback');
  f.pull.head.sha = candidateSha;
  expect(recoverDelivery('closure', 'closure readback')).toMatchObject({ closed: true });
});

it('enforces coordinator identity and exposes task-ready CLI JSON and text', () => {
  f.issues.get(8)!.body = header('—');
  const input = { command: 'task-ready', projectId: 'sample', issue: 8 };
  expect(() => runTaskVerb(configuration(), actors.implementer, input)).toThrow(VerbRefusal);
  expect(runTaskVerb(configuration(), actors.coordinator, input)).toMatchObject({ command: 'task-ready', result: { issue: 8 } });
  for (const format of ['json', 'text']) {
    const write = vi.fn();
    runCli(['task-ready', '--config', fixtureFile.path, '--project', 'sample', '--role', 'coordinator', '--session', 'coordinator', '--issue', '8', '--format', format], write);
    expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"changed":false' : 'Ready: #8');
  }
});

it.each(['legacy', 'verb'])('assigns purpose scopes independently of %s primary scope and exposes a failed review in task and PR status', protocol => {
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push(
    { id: 'CI', meaning: 'Candidate CI', source: 'ci', next: 'Observe checks', requiredForDelivery: true },
  );
  if (protocol === 'verb') {
    const state = f.state(); state.assignment = null; state.binding = null; f.setState(state);
    assign('implementer', actors.implementer.sessionId);
  }
  expect(f.state().assignment!.scope).toEqual(protocol === 'legacy' ? ['SCOPE'] : ['SCOPE', 'REVIEW', 'ACCEPTANCE', 'CI']);
  run('task-result', { pr: 17, summary: 'Bounded primary result' });
  assign();
  expect(f.state().decisionAssignments[0].scope).toEqual(['REVIEW']);
  review(); assign('acceptor');
  expect(f.state().decisionAssignments[1].scope).toEqual(['ACCEPTANCE']);
  review('changes');
  const settings = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  expect(projectTaskStatus(settings, 8).decisions).toContainEqual(expect.objectContaining({ scope: 'REVIEW', decision: expect.objectContaining({ verdict: 'failed' }) }));
  expect(prStatus(settings, observePr(settings, 17)).rows).toContainEqual(expect.objectContaining({ id: 'REVIEW', status: expect.stringContaining('failed') }));
});

it('rejects a wrongly scoped review and recovers through release and reassign, including an existing receipt', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign();
  const wrong = f.state(); wrong.decisionAssignments[0].scope = ['SCOPE']; f.setState(wrong);
  expect(() => review('changes')).toThrow('no current-cycle review criterion');
  expect(() => review('changes')).toThrow('release and reassign');
  expect(comments).toHaveLength(0);
  run('task-release', { targetRole: 'reviewer' }, actors.coordinator);
  assign(); review('changes');
  expect(f.state().decisionAssignments.map(a => [a.active, a.scope])).toEqual([[false, ['SCOPE']], [true, ['REVIEW']]]);
  expect(comments).toHaveLength(1);
});

it('refuses review success on retry when the configured review criterion or decision role is removed', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign(); review();
  const settings = f.config.projects.sample.githubReadiness!;
  delete settings.decisionRoles;
  expect(() => review()).toThrow('no current-cycle review criterion');
  settings.taskDefaults!.outcomes = settings.taskDefaults!.outcomes.filter(row => row.source !== 'review');
  expect(() => review()).toThrow('no current-cycle review criterion');
  expect(comments).toHaveLength(1);
});

function configured(withResult = true) {
  const settings = f.config.projects.sample.githubReadiness!;
  settings.decisions = {
    review: { roles: ['reviewer'], criterion: 'REVIEW', marker: 'Inspection', verdicts: { positive: 'approve', negative: 'changes' }, required: 'all', kind: 'agent', guidance: 'code-review', humanHandoff: false },
    acceptance: { roles: ['acceptor', 'business'], criterion: 'ACCEPTANCE', marker: 'Product', verdicts: { positive: 'accept', negative: 'reject' }, required: 'all', kind: 'agent', guidance: 'product', humanHandoff: false },
  };
  f.config.roles.business = { ...f.config.roles.acceptor };
  for (const row of settings.taskDefaults!.outcomes) row.requiredForDelivery = true;
  if (withResult) run('task-result', { pr: 17, summary: 'Verified candidate for independent decisions' });
  return settings;
}
const checked = '## Checked\nAC-01: ran the CLI from the PR head; observed the expected output.';
const decide = (role = 'acceptor', verdict = 'accept', notes = checked) => run('decide', { pr: 17, verdict, notes }, { role, sessionId: role });

it('delivers with configured verbs only after both independent product acceptors accept', () => {
  const settings = configured(false);
  settings.taskDefaults!.outcomes.push({ id: 'TASK-CHECK', meaning: 'Exact candidate CI', source: 'ci', next: 'Observe checks', requiredForDelivery: true });
  const readiness = () => prStatus(readinessForIssue(settings, 8), observePr(readinessForIssue(settings, 8), 17), nativeCiEvidence());
  expect(readiness().rows.find(row => row.id === 'TASK-CHECK')).toMatchObject({ verdict: 'passed', status: '✅ passed — native CI, configured workflow: success' });
  expect(readiness().rows.find(row => row.id === 'SCOPE')!.status).toBe('❔ unknown — independent decision required');
  for (const id of ['REVIEW', 'ACCEPTANCE']) expect(readiness().rows.find(row => row.id === id)!.status).toBe('❔ unknown — configured independent decisions missing');
  expect(readiness().blockers.some(blocker => blocker.criterion.startsWith('TASK-CHECK:'))).toBe(false);
  const dependent = f.issues.get(11)!; dependent.body = header('#8'); dependent.labels = [{ name: 'waiting' }];
  run('task-start'); run('task-result', { pr: 17, summary: 'Verified candidate' });
  assign(); decide('reviewer', 'approve', 'Independent review');
  expect(comments[0].body).toContain(`Inspection: APPROVE @ ${candidateSha}`);
  assign('acceptor'); assign('business');
  f.pull.draft = false;
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('ACCEPTANCE');
  expect(dependent.labels).toEqual([{ name: 'waiting' }]);
  decide();
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('ACCEPTANCE');
  decide('business', 'reject');
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('ACCEPTANCE');
  f.ciSpy.mockClear();
  const brief = vi.spyOn(ciBrief, 'ciActionableBrief');
  const result = decide('business');
  expect(brief).toHaveBeenCalledTimes(1);
  brief.mockRestore();
  expect(f.ciSpy).toHaveBeenCalledTimes(1);
  expect(result.next).toBe('Delivery ready');
  expect(decide('business').requestId).toBe(result.requestId);
  expect(comments.at(-1)!.body).toContain(`Product: ACCEPT @ ${candidateSha}`);
  const status = projectTaskStatus(readinessForIssue(settings, 8), 8);
  expect(status.decisions.at(-1)!.decision?.verdict).toBe('passed');
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true, closed: true, promoted: [11] });
  expect(dependent.labels).toEqual([{ name: 'ready' }]);
});

it('validates product evidence, optional human handoff and reserved human publication', () => {
  const settings = configured(); assign(); review(); comments = []; assign('acceptor');
  for (const notes of ['Missing headings', '## Checked\n\n## Other\nSomething', '## Checked\n\n# Other\nSomething', '## Checked\n\n']) expect(() => decide('acceptor', 'accept', notes)).toThrow('Checked');
  expect(f.state().decisions).toHaveLength(1);
  expect(() => decide('acceptor', 'approve')).toThrow('verdict');
  settings.decisions!.acceptance.humanHandoff = true;
  expect(() => decide()).toThrow('For a human');
  const notes = checked + '\n## For a human\nRun make help; check the advertised CLI commands.';
  decide('acceptor', 'reject', notes);
  expect(comments[0].body).toContain(notes);
  settings.decisions!.acceptance.kind = 'human';
  expect(() => decide('acceptor', 'accept', notes)).toThrow('reserved');
  settings.decisions!.acceptance.kind = 'agent';
  expect(() => run('review', { pr: 17, verdict: 'accept', notes }, actors.acceptor)).toThrow('purpose');
});

it.each([1, 2, 3, 4, 5])('accepts product evidence in subsections beneath a level %i Checked heading', level => {
  configured(); assign(); review(); comments = []; assign('acceptor');
  const notes = `${'#'.repeat(level)} Checked\r\n\r\n${'#'.repeat(level + 1)} AC-01\r\nRan the exact-head CLI; observed the expected output.\r\n${'#'.repeat(level)} Other\r\nSeparate notes.`;
  decide('acceptor', 'accept', notes);
  expect(f.state().decisions.at(-1)!.verdict).toBe('passed');
  expect(comments[0].body).toContain(notes);
});

it('uses configured any policy and rejects a changed head during product comment publication', () => {
  const settings = configured(); settings.decisions!.acceptance.required = 'any';
  assign(); review(); comments = []; assign('acceptor'); assign('business');
  decide();
  const contract = readinessForIssue(settings, 8);
  expect(prStatus(contract, observePr(contract, 17)).rows.find(r => r.id === 'ACCEPTANCE')!.verdict).toBe('passed');
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.pull.head.sha = previousSha; });
  expect(() => decide('business')).toThrow(/candidate changed|Confirmed candidate|Publication pending/);
});

it('shares review-alias retry receipts and supports purpose and verdict words beyond review or acceptance', () => {
  const settings = configured(); assign();
  const original = review();
  const progress = vi.fn();
  const alias = runTaskVerb(f.config, actors.reviewer, { command: 'decide', projectId: 'sample', issue: 8, pr: 17, verdict: 'approve', notes: 'Independent evidence' }, progress);
  expect(progress).toHaveBeenCalledWith('decide: recording decision and observing candidate readiness...\n');
  expect(alias.requestId).toBe(original.requestId);
  expect(comments).toHaveLength(1);
  f.config.roles.business.permissions = ['github.decision'];
  settings.decisions!.business = { ...settings.decisions!.acceptance, roles: ['business'], marker: 'Release', verdicts: { positive: 'ready', negative: 'hold' } };
  delete settings.decisions!.acceptance;
  assign('business'); decide('business', 'ready');
  expect(f.state().decisions.at(-1)!.purpose).toBe('business');
  expect(comments.at(-1)!.body).toContain(`Release: READY @ ${candidateSha}`);
  expect(projectTaskStatus(readinessForIssue(settings, 8), 8).decisions.at(-1)!.purpose).toBe('business');
});

it('publishes product decisions through the CLI with JSON receipts and recovers uncertain comment writes', () => {
  configured(); assign(); review(); comments = []; assign('acceptor');
  const directory = temporaryDirectory('product-decision-');
  const notes = path.join(directory.path, 'notes.md');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(notes, checked); fs.writeFileSync(config, JSON.stringify(f.config));
  const argv = ['--config', config, '--project', 'sample', '--role', 'acceptor', '--session', 'acceptor', '--issue', '8', '--pr', '17', '--verdict', 'accept', '--notes', notes, '--format', 'json', 'decide'];
  uncertain = 'comment';
  expect(() => runCli(argv, () => {})).toThrow('uncertain');
  uncertain = '';
  const output: string[] = []; runCli(argv, value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ command: 'decide', requestId: f.state().decisions.at(-1)!.id });
  expect(comments).toHaveLength(1);
  directory.remove();
});

it('rejects product scope without its configured criterion and never accepts caller-supplied revision or purpose', () => {
  configured(); assign(); review(); comments = []; assign('acceptor');
  const state = f.state(); state.decisionAssignments.find(a => a.role === 'acceptor')!.scope = ['SCOPE']; f.setState(state);
  expect(() => decide()).toThrow('no current-cycle acceptance criterion');
  expect(comments).toHaveLength(0);
  for (const extra of [{ sha: previousSha }, { purpose: 'review' }]) expect(() => run('decide', { pr: 17, verdict: 'accept', notes: checked, ...extra }, actors.acceptor)).toThrow();
});

it('keeps the compatibility decision interface from impersonating reserved human decisions', () => {
  const settings = configured(); assign(); review(); comments = []; assign('acceptor');
  settings.decisions!.acceptance.kind = 'human';
  const state = f.state();
  expect(() => recordGithubDecision(f.config, actors.acceptor, {
    projectId: 'sample', issue: 8, action: 'record', requestId: 'human-attempt', expectedVersion: state.version,
    assignmentId: state.decisionAssignments.find(a => a.role === 'acceptor')!.id, purpose: 'acceptance', pr: 17, sha: candidateSha, workCycle: 1,
    scope: ['ACCEPTANCE'], verdict: 'passed', evidence: [f.pull.html_url], reason: checked,
  })).toThrow('reserved');
  expect(f.state().decisions).toHaveLength(1);
});

it('supports legacy acceptance roles and reports unknown after their policy is removed', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign(); review(); comments = []; assign('acceptor'); decide();

  expect(comments[0].body).toContain(`Acceptance: ACCEPT @ ${candidateSha}`);
  delete f.config.projects.sample.githubReadiness!.decisionRoles;
  const contract = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  expect(projectTaskStatus(contract, 8).decisions.at(-1)!.decision).toBeNull();
  expect(prStatus(contract, observePr(contract, 17)).rows.find(row => row.id === 'ACCEPTANCE')!.verdict).toBe('unknown');
});

it('requires configured decision criteria even when an outcome was marked optional', () => {
  const settings = configured();
  settings.taskDefaults!.outcomes.find(row => row.id === 'ACCEPTANCE')!.requiredForDelivery = false;
  const contract = readinessForIssue(settings, 8);
  const status = prStatus(contract, observePr(contract, 17));
  expect(status.rows.find(row => row.id === 'ACCEPTANCE')!.requiredForDelivery).toBe(true);
  expect(status.blockers.some(blocker => blocker.criterion.includes('ACCEPTANCE'))).toBe(true);
});

it.each([['review', 'x'], ['decide', 'x'], ['review', '"'], ['decide', '"'], ['review', 'я'], ['decide', 'я']])('supports 16000-character %s notes (%s) and refuses larger notes before side effects', (command, character) => {
  configured(); assign();
  const notes = character.repeat(16000);
  const fields = { pr: 17, verdict: 'approve', notes };
  const result = run(command, fields, actors.reviewer);
  expect(f.state().decisions.at(-1)!.reason).toBe(notes.slice(0, 500));
  expect(f.state().decisions.at(-1)!.evidence).toContain(comments.at(-1)!.html_url);
  expect(comments.at(-1)!.body).toContain(notes);
  expect(JSON.parse(f.state().requests.find(r => r.id === result.requestId)!.operation!).reason).toHaveLength(500);
  expect(JSON.stringify(f.state())).not.toContain(notes);
  expect(Buffer.byteLength(f.issues.get(8)!.body, 'utf8')).toBeLessThan(65536);
  expect(run(command, fields, actors.reviewer).requestId).toBe(result.requestId);
  expect(comments).toHaveLength(1);
  for (const notes of ['x'.repeat(16001), ' '.repeat(16002)]) expect(() => run(command, { ...fields, notes }, actors.reviewer)).toThrow(`NOTES limit is 16000 characters; actual length ${notes.length}`);
  expect(() => run(command, { ...fields, notes: ' \n' }, actors.reviewer)).toThrow('NOTES must contain');
  expect(f.state().decisions).toHaveLength(1);
});

it('recovers comment evidence publication after a persisted write throws without duplicating full notes', () => {
  configured(); assign();
  const notes = '"'.repeat(16000);
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8') && f.state().requests.some(r => r.id.startsWith('comment-'))) throw new Error('Evidence write uncertain');
  });
  expect(() => run('review', { pr: 17, verdict: 'approve', notes }, actors.reviewer)).toThrow('Canonical write failed or uncertain');
  expect(comments).toHaveLength(1);
  f.afterWrite();
  run('review', { pr: 17, verdict: 'approve', notes }, actors.reviewer);
  expect(comments).toHaveLength(1);
  expect(f.state().decisions[0].evidence).toEqual([f.pull.html_url, comments[0].html_url]);
  expect(f.state().requests.every(r => !r.operation!.includes(notes))).toBe(true);
});

it('refuses metadata overflow before a decision or comment is saved and names the byte cap', () => {
  configured(); assign();
  const state = f.state();
  state.legacy.references = ['https://example.com/' + 'x'.repeat(64000 - Buffer.byteLength(JSON.stringify(state, null, 2), 'utf8'))];
  f.issues.get(8)!.body = f.issues.get(8)!.body.replace(/```json\n[\s\S]*?\n```/, () => '```json\n' + JSON.stringify(state, null, 2) + '\n```');
  const patches = f.calls.filter(c => c.patch).length;
  try {
    run('review', { pr: 17, verdict: 'approve', notes: '"'.repeat(16000) }, actors.reviewer);
    expect.fail('Metadata overflow must be refused');
  } catch (error) {
    expect(error).toBeInstanceOf(VerbRefusal);
    expect((error as Error).message).toContain('65536-byte cap');
  }
  expect(f.calls.filter(c => c.patch)).toHaveLength(patches);
  expect(f.state().decisions).toHaveLength(0);
  expect(comments).toHaveLength(0);
});

it('requires the same actor and a current independent decision before linking comment evidence', () => {
  configured(); assign(); const result = review();
  const baseline = f.state();
  const link = (actor = actors.reviewer) => recordGithubDecision(f.config, actor, { projectId: 'sample', issue: 8, requestId: 'evidence-check', expectedVersion: f.state().version, action: 'link-comment', decisionId: result.requestId, reference: comments[0].html_url });
  expect(() => link(actors.acceptor)).toThrow('Own decision');
  const mutations = [
    (state: typeof baseline) => { state.decisionAssignments = []; },
    (state: typeof baseline) => { state.decisionAssignments[0].workCycle++; },
    (state: typeof baseline) => { state.assignment = null; },
    (state: typeof baseline) => { state.decisions[0].requirementsHash = 'b'.repeat(64); },
    () => { f.pull.head.sha = previousSha; },
    (state: typeof baseline) => { state.decisions[0].revokedAt = state.updatedAt; },
  ];
  for (const change of mutations) {
    const state = structuredClone(baseline); f.pull.head.sha = candidateSha; change(state); f.setState(state);
    expect(() => link()).toThrow('Current owned decision');
  }
  f.pull.head.sha = candidateSha; f.setState(baseline);
  delete f.config.projects.sample.githubReadiness!.decisions!.review;
  expect(() => link()).toThrow('Current owned decision');
});

it('preserves exact-SHA CI readiness when the observed PR has no branch name', () => {
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'Native candidate CI', source: 'ci', next: 'Observe configured checks', requiredForDelivery: true });
  run('task-result', { pr: 17, summary: 'Verified candidate' });
  Reflect.deleteProperty(f.pull.head, 'ref');
  const settings = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  expect(prCheck(settings, 17).ci).toMatchObject({ state: 'verified-green', sha: candidateSha, ref: '', ref_url: null, command: null });
});

it('refuses assignment and acceptance until earlier review is published and passed for the same head', () => {
  configured();
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  assign(); review('changes');
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  review(); assign('acceptor');
  f.pull.head.sha = previousSha;
  run('task-result', { pr: 17, summary: 'New head verified' });
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  expect(() => decide()).toThrow('Earlier decision review');
  f.pull.head.sha = candidateSha;
  run('task-result', { pr: 17, summary: 'Original head restored' });
  expect(assign('acceptor').alias).toBe('acceptor-8');
  expect(decide()).toMatchObject({ result: { status: 'published' } });
});

it.each(['clean', 'resolution', 'unavailable', 'missing base', 'disabled'])('gates later decisions on proven review carry-over after a base merge: %s', mode => {
  const settings = configured();
  assign(); review(); assign('acceptor');
  const reviewId = f.state().decisions[0].id;
  const base = 'c'.repeat(40);
  f.pull.head.sha = previousSha;
  f.pull.base.sha = base;
  if (mode === 'missing base') Reflect.deleteProperty(f.pull, 'base');
  if (mode === 'disabled') settings.decisions!.review.carryOverOnBaseMerge = false;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    if (mode === 'unavailable') throw new Error('Missing Git objects');
    if (args!.includes('--remerge-diff')) return mode === 'resolution' ? 'resolution diff' : '';
    if (args![0] === 'show') return `${candidateSha} ${base}`;
    return base;
  });
  run('task-result', { pr: 17, summary: 'Merged candidate verified' });
  const status = prStatus(readinessForIssue({ ...settings, root: f.config.projects.sample.root }, 8), observePr(readinessForIssue(settings, 8), 17));
  expect(status.rows.find(row => row.id === 'REVIEW')!.verdict).toBe(mode === 'clean' ? 'passed' : 'unknown');
  if (mode === 'clean') {
    expect(assign('acceptor').alias).toBe('acceptor-8');
    expect(decide()).toMatchObject({ result: { status: 'published' } });
    expect(f.state().decisions.at(-1)).toMatchObject({ purpose: 'acceptance', sha: previousSha });
  } else {
    expect(() => assign('acceptor')).toThrow('Earlier decision review');
    expect(() => decide()).toThrow('Earlier decision review');
  }
  expect(f.state().decisions.filter(decision => decision.purpose === 'review')).toEqual([
    expect.objectContaining({ id: reviewId, sha: candidateSha }),
  ]);
});

it('refuses other writers during a pending result and permits the owning command retry', () => {
  configured();
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Unavailable'); });
  expect(() => run('task-result', { pr: 17, summary: 'Candidate' })).toThrow('Publication pending');
  const pending = f.state().requests.at(-1)!.id;
  for (const [command, fields, actor] of [
    ['task-assign', { targetRole: 'reviewer', targetSession: 'reviewer' }, actors.coordinator],
    ['task-release', { targetRole: 'implementer' }, actors.coordinator],
    ['task-start', {}, actors.implementer],
    ['deliver', { pr: 17 }, actors.coordinator],
    ['task-ready', {}, actors.coordinator],
  ] as const) expect(() => run(command, fields, actor)).toThrow(pending);
  f.hook();
  expect(run('task-result', { pr: 17, summary: 'Candidate' })).toMatchObject({ result: { status: 'published' } });
});

it.each(['review', 'decide', 'task-result'])('keeps a failed %s invocation bound to its original head across CLI restart', command => {
  configured();
  if (command !== 'task-result') assign();
  const directory = temporaryDirectory('bound-retry-');
  const notes = path.join(directory.path, 'notes.md');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(notes, 'Reviewed original head');
  fs.writeFileSync(config, JSON.stringify(f.config));
  const argv = ['--config', config, '--project', 'sample', '--role', command === 'task-result' ? 'implementer' : 'reviewer',
    '--session', command === 'task-result' ? actors.implementer.sessionId : actors.reviewer.sessionId,
    '--issue', '8', '--pr', '17', '--format', 'json',
    ...(command === 'task-result' ? ['--summary', 'Verified original head'] : ['--verdict', 'approve', '--notes', notes]), command];
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Unavailable'); });
  expect(() => runCli(argv, () => {})).toThrow('Publication pending');
  const retained = f.state();
  f.hook(); f.pull.head.sha = previousSha;
  let refusal: unknown;
  try { runCli(argv, () => {}); } catch (error) { refusal = error; }
  expect(refusal).toBeInstanceOf(VerbRefusal);
  expect((refusal as Error).message).toBe(`head changed since the original request (${candidateSha} → ${previousSha}); re-check the new head`);
  expect(f.state()).toEqual(retained);
  expect(comments).toEqual([]);
  f.pull.head.sha = candidateSha;
  const output: string[] = [];
  runCli(argv, value => output.push(value));
  expect(JSON.parse(output[0]).result).toMatchObject({ status: 'published' });
  directory.remove();
});

it('requires earlier legacy acceptance before a third configured purpose', () => {
  const settings = configured();
  settings.decisions!.acceptance.criterion = '';
  settings.decisions!.acceptance.roles = ['acceptor'];
  settings.decisions!.business = { ...settings.decisions!.acceptance, roles: ['business'] };
  assign(); review();
  expect(() => assign('business')).toThrow('Earlier decision acceptance');
});

it('assigns replacement ordinals within a cycle, keeps retries stable and projects distinct thread identities', () => {
  const first = assign();
  expect(first.alias).toBe('reviewer-8');
  run('task-release', { targetRole: 'reviewer' }, actors.coordinator);
  const replacement = assign('reviewer', 'replacement-thread');
  expect(replacement.alias).toBe('reviewer-8-2');
  expect(assign('reviewer', 'replacement-thread').alias).toBe('reviewer-8-2');
  expect(f.state().decisionAssignments.map(a => a.owner)).toEqual(['reviewer-8', 'reviewer-8-2']);

});

it.each(['moved', 'closed', 'merged'])('retires a pending comment when its PR is %s without losing the decision', disposition => {
  configured(); assign();
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8') && f.state().requests.some(r => r.id.startsWith('comment-'))) throw new Error('Evidence write uncertain');
  });
  expect(() => review()).toThrow('Canonical write failed or uncertain');
  f.afterWrite();
  const recorded = f.state().decisions[0];
  const pending = f.state().requests.find(r => r.id.startsWith('comment-'))!;
  expect(pending.publication!.status).toBe('pending');
  expect(() => assign('business')).toThrow(`wait for reviewer-8 review ${recorded.id} to finish`);
  if (disposition === 'moved') f.pull.head.sha = previousSha;
  if (disposition === 'closed') f.pull.state = 'closed';
  if (disposition === 'merged') f.pull.merged = true;
  const settings = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  const task = projectTaskStatus(settings, 8);
  expect(task.publication).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: pending.id, status: 'superseded' })]));
  expect(prStatus(settings, observePr(settings, 17)).publication).toContain('superseded');
  expect(() => recordGithubDecision(f.config, actors.reviewer, { projectId: 'sample', issue: 8, requestId: pending.id, action: 'retry' })).toThrow(VerbRefusal);
  expect(() => review()).toThrow(VerbRefusal);
  expect(f.state().decisions[0]).toEqual(recorded);
  run('task-result', { pr: 17, summary: 'Fresh result after supersession' });
  f.config.roles.replacement = { ...f.config.roles.reviewer };
  f.config.projects.sample.githubReadiness!.decisions!.review.roles.push('replacement');
  assign('replacement');
  run('task-release', { targetRole: 'replacement' }, actors.coordinator);
  expect(f.state().requests.find(r => r.id === pending.id)!.publication!.status).toBe('superseded');
  expect(f.state().decisions[0]).toEqual(recorded);
  const directory = temporaryDirectory('superseded-status-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(f.config));
  for (const command of ['task-status', 'pr-status']) {
    for (const format of ['json', 'text']) {
      const output: string[] = [];
      runCli(['--config', config, '--project', 'sample', '--issue', '8', ...(command === 'pr-status' ? ['--pr', '17'] : []), '--format', format, command], value => output.push(value));
      expect(output.join('')).toContain('superseded');
    }
  }
  directory.remove();
  f.pull.head.sha = candidateSha; f.pull.state = 'open'; f.pull.merged = false;
  expect(() => recordGithubDecision(f.config, actors.reviewer, { projectId: 'sample', issue: 8, requestId: pending.id, action: 'retry' })).toThrow('Publication superseded');
  run('task-result', { pr: 17, summary: 'Restored candidate verified again' });
  expect(() => review()).toThrow('Publication superseded');
});

it.each(['review', 'decide'])('retires a stale pending %s after a historical requirements edit and unblocks reconciliation', command => {
  const settings = configured(); assign();
  const retry = () => run(command, { pr: 17, verdict: 'approve', notes: 'Independent evidence' }, actors.reviewer);
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8') && f.state().requests.some(r => r.id.startsWith('comment-'))) throw new Error('Evidence write uncertain');
  });
  expect(retry).toThrow(VerbRefusal);
  f.afterWrite();
  const recorded = f.state().decisions[0];
  const pending = f.state().requests.filter(r => r.publication?.status === 'pending').map(r => r.id);
  expect(pending.length).toBeGreaterThan(0);
  // Current task-edit still refuses the in-flight writer. The historical #182 edit
  // is reproduced at the controlled GitHub body boundary, without bypassing admission.
  const directory = temporaryDirectory('stale-review-edit-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(f.config));
  const edit = () => runCli(['task-edit', '--config', config, '--project', 'sample', '--role', 'coordinator', '--session', 'director', '--issue', '8', '--state', 'auto'], () => {});
  expect(edit).toThrow(/wait for|Publication pending/);
  directory.remove();
  f.issues.get(8)!.body += '\nRequirements narrowed by the historical task-edit.\n';
  expect(retry).toThrow(/Publication superseded;.*make task-reconcile/);
  expect(f.state().requests.filter(r => pending.includes(r.id)).every(r => r.publication?.status === 'superseded')).toBe(true);
  const contract = readinessForIssue(settings, 8);
  expect(prStatus(contract, observePr(contract, 17)).rows.find(r => r.id === 'REVIEW')!.verdict).not.toBe('passed');
  expect(run('task-reconcile')).toMatchObject({ result: { status: 'recorded' } });
  expect(projectTaskStatus(settings, 8).requirementsCurrent).toBe(true);
  expect(f.state().decisions[0]).toEqual(recorded);
  expect(retry).toThrow(VerbRefusal);
});

it.each(['task-ready', 'deliver', 'pr-status-update'])('persists retirement before %s side effects so restored heads cannot resurrect receipts', command => {
  configured();
  const state = f.state();
  state.requests.push({ id: 'abandoned', digest: 'b'.repeat(64), publication: { pr: 17, sha: previousSha, workCycle: 1, status: 'pending', error: null } });
  f.setState(state);
  f.issues.get(8)!.body = header('—') + '\n' + f.issues.get(8)!.body;
  if (command === 'task-ready') run(command, {}, actors.coordinator);
  else if (command === 'deliver') {
    f.pull.draft = false;
    expect(() => run(command, { pr: 17 }, actors.coordinator)).toThrow('Delivery blocked');
  } else {
    const settings = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
    prCheck(settings, 17);
  }
  expect(f.state().requests.find(r => r.id === 'abandoned')!.publication!.status).toBe('superseded');
  f.pull.head.sha = previousSha;
  expect(projectTaskStatus(readinessForIssue(f.config.projects.sample.githubReadiness!, 8), 8).publication).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: 'abandoned', status: 'superseded' })]));
});

it('returns JSON only after the current-head review permits acceptor assignment', () => {
  configured();
  const directory = temporaryDirectory('ordered-assignment-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(f.config));
  const argv = ['--config', config, '--project', 'sample', '--role', 'coordinator', '--session', actors.coordinator.sessionId,
    '--issue', '8', '--target-role', 'acceptor', '--target-session', 'acceptor', '--format', 'json', 'task-assign'];
  const output: string[] = [];
  let refusal: unknown;
  try { runCli(argv, value => output.push(value)); } catch (error) { refusal = error; }
  expect(refusal).toBeInstanceOf(VerbRefusal);
  expect((refusal as Error).message).toMatch(/^Earlier decision review must be published and passed for [a-f0-9]{40}$/);
  expect(output).toEqual([]);
  assign(); review();
  runCli(argv, value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ command: 'task-assign', alias: 'acceptor-8' });
  directory.remove();
});

it('requires all assigned reviewers when configured before assigning the next purpose', () => {
  const settings = configured();
  f.config.roles.second = { ...f.config.roles.reviewer };
  settings.decisions!.review.roles.push('second');
  assign(); assign('second');
  review();
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  run('decide', { pr: 17, verdict: 'approve', notes: 'Independent second review' }, { role: 'second', sessionId: 'second' });
  expect(assign('acceptor').alias).toBe('acceptor-8');
});

it('reconciles changed requirements only for the owner and retains explicit retry receipts', () => {
  expect(() => run('task-reconcile')).toThrow('not changed');
  f.issues.get(8)!.body += '\nNew requirement.\n';
  expect(() => run('task-reconcile', {}, { ...actors.implementer, sessionId: 'foreign' })).toThrow('owned');
  expect(f.calls.filter(call => call.patch)).toHaveLength(0);
  const result = run('task-reconcile');
  expect(run('task-reconcile').requestId).toBe(result.requestId);
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).requirementsCurrent).toBe(true);
  f.issues.get(8)!.body += '\nAnother requirement.\n';
  expect(run('task-reconcile').requestId).not.toBe(result.requestId);
});

it('enforces only the assigning project reserve and permits equality and unknown', () => {
  const core = { remaining: 999, limit: 5000, resets_at: '2026-11-11T14:33:00Z' };
  vi.mocked(githubProcess.githubCore).mockReturnValue(core);
  expect(() => assign()).toThrow('GitHub reserve: 999 left < 1000, resets 14:33');
  expect(() => run('task-start')).not.toThrow();
  f.config.projects.sample.capacity.github.reserve = 999;
  expect(() => assign()).not.toThrow();
});

it('blocks primary assignment before writes for backlog, waiting and missing ready while decisions remain assignable', () => {
  for (const labels of [['backlog', 'ready'], ['waiting', 'ready'], []]) {
    f.issues.get(8)!.labels = labels.map(name => ({ name }));
    expect(() => assign('implementer', 'new-worker')).toThrow(/backlog|waiting|ready label required/);
    expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).advisory.admission).toMatchObject({ state: 'no', next: expect.stringMatching(/root|coordinator/) });
  }
  expect(f.calls.some(c => c.patch)).toBe(false);
  f.issues.get(8)!.labels = [{ name: 'backlog' }];
  expect(assign().command).toBe('task-assign');
});

it('publishes literal environment summaries and file notes through the owning CLI', () => {
  const temp = temporaryDirectory('literal-verbs-');
  try {
    const config = path.join(temp.path, 'config.json');
    const notes = path.join(temp.path, 'notes.md');
    fs.writeFileSync(config, JSON.stringify(f.config));
    const checked = `## Checked\n${literalText}`;
    fs.writeFileSync(notes, checked);
    const argv = ['--config', config, '--project', 'sample', '--issue', '8', '--pr', '17', '--checkout', '/worker/selected'];
    vi.stubEnv('SUMMARY', literalText);
    runCli([...argv, '--role', 'implementer', '--session', actors.implementer.sessionId, '--make-env', 'task-result'], () => {});
    expect(f.state().progress!.reason).toBe(literalText);
    assign();
    runCli([...argv, '--role', 'reviewer', '--session', actors.reviewer.sessionId, '--verdict', 'approve', '--notes', notes, 'review'], () => {});
    expect(comments.at(-1)!.body).toContain(checked);
    expect(vi.mocked(bindTaskCheckout).mock.lastCall?.slice(-2)).toEqual(['/worker/selected', candidateSha]);
    assign('acceptor', actors.acceptor.sessionId);
    runCli([...argv, '--role', 'acceptor', '--session', actors.acceptor.sessionId, '--verdict', 'accept', '--notes', notes, 'decide'], () => {});
    expect(comments.at(-1)!.body).toContain(checked);
    expect(vi.mocked(bindTaskCheckout).mock.lastCall?.slice(-2)).toEqual(['/worker/selected', candidateSha]);
  } finally { vi.unstubAllEnvs(); temp.remove(); }
});

it.each(['task-ready', 'deliver'])('refuses %s while another actor has an unfinished command', command => {
  const state = f.state();
  state.requests.push(commandReceipt(actors.implementer, { verb: 'task-result', issue: 8, pr: 17, head: candidateSha, alias: 'implementer-8', recovery: 'Repeat result' }, {}, state.updatedAt));
  f.setState(state);
  expect(() => run(command, command === 'deliver' ? { pr: 17 } : {}, actors.coordinator)).toThrow('wait for implementer-8 task-result');
  expect(f.calls.some(c => c.patch)).toBe(false);
});

it('serializes a second writer arriving between canonical preflight and PATCH', () => {
  run('task-result', { pr: 17, summary: 'Initial result' });
  const initialResult = f.state().progress;
  assign();
  let interleaved = false;
  let refusal: unknown;
  f.hook((endpoint, patch) => {
    if (interleaved || !patch || !endpoint.endsWith('/issues/8')) return;
    interleaved = true;
    try { run('task-result', { pr: 17, summary: 'Concurrent result' }); } catch (error) { refusal = error; }
  });
  review();
  expect(interleaved).toBe(true);
  expect(refusal).toBeInstanceOf(VerbRefusal);
  expect(f.state().progress).toEqual(initialResult);
  expect(f.state().requests.some(r => r.command?.verb === 'task-result')).toBe(true);
});

it('refuses delivery of green reviewed heads behind the current base before any merge or closure', () => {
  run('task-start');
  run('task-result', { pr: 17, summary: 'Verified candidate' });
  assign(); review(); f.pull.draft = false;
  const original = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => String(args[1]?.[1]).includes('/compare/') ? JSON.stringify({ behind_by: 1 }) : original(...args));
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('behind main: merge origin/main and resolve conflicts; rerun CI, task-result');
  expect(f.pull.merged).toBe(false);
  expect(f.issues.get(8)!.state).toBe('open');
  expect(vi.mocked(child.execFileSync).mock.calls.some(c => c[1]?.[0] === 'pr' || c[1]?.[0] === 'issue')).toBe(false);
  vi.mocked(child.execFileSync).mockImplementation(original);
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true, closed: true });
});

it('records delivery before deferring a pending dependent and recovers on explicit retry', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  f.pull.draft = false;
  const dependent = canonicalState(11);
  dependent.requirements.snapshot = issueRequirements(header('#8'));
  dependent.requirements.hash = createHash('sha256').update(dependent.requirements.snapshot).digest('hex');
  dependent.requests.push({ id: 'pending-decide', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null } });
  f.setState(dependent, header('#8'));
  f.issues.get(11)!.labels = [{ name: 'waiting' }];
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  dependent.requests[0].publication!.pr = 19;
  f.setState(dependent, header('#8'));
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => String(args?.[1]).endsWith('/pulls/19')
    ? JSON.stringify({ head: { sha: candidateSha }, state: 'open', merged: false }) : transport(command, args, options));
  const result = run('deliver', { pr: 17 }, actors.coordinator);
  expect(result).toMatchObject({ merged: true, closed: true, promoted: [], deferred: [{ issue: 11, reason: 'pending pending-decide', command: 'make task-ready PROJECT=sample ROLE=coordinator SESSION=director ISSUE=11' }] });
  expect(result.next).toContain('promotion deferred: #11 (pending pending-decide)');
  expect(f.state().delivery).toMatchObject({ pr: 17, sha: candidateSha });
  const version = f.state().version;
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ deferred: [{ issue: 11 }] });
  expect(f.state().version).toBe(version);
  dependent.requests[0].publication!.status = 'published';
  f.setState(dependent, header('#8'));
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ promoted: [11], deferred: [] });
  expect(mergeCalls()).toHaveLength(1);
});

it('recovers missing delivery records after merge and uncertain record writes', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  f.pull.draft = false; f.pull.merged = true; f.issues.get(8)!.state = 'closed';
  const status = () => {
    const output: string[] = [];
    runCli(['task-status', '--config', 'examples/factory.yaml', '--project', 'sample', '--issue', '8', '--format', 'json'], value => output.push(value));
    return JSON.parse(output[0]);
  };
  expect(status().phase).toBe('Delivered (record pending)');
  expect(status().next).toContain('ISSUE=8 PR=17');
  expect(status().next).toContain('make deliver PROJECT=sample ROLE=coordinator SESSION=<coordinator-thread> ISSUE=8 PR=17');
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/issues/8')) throw new Error('Record outage'); });
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Record outage');
  f.hook();
  run('deliver', { pr: 17 }, actors.coordinator);
  expect(status().phase).toBe('Delivered — merge and closure recorded');
  expect(mergeCalls()).toHaveLength(0);
});

it('refuses conflicting delivery record writes and recovers uncertain readback', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  f.pull.draft = false;
  const originalBody = f.issues.get(8)!.body;
  f.hook(endpoint => {
    if (endpoint === 'user' && f.pull.merged) f.issues.get(8)!.body += '\nConcurrent edit';
  });
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Issue changed before delivery record');
  f.hook();
  f.issues.get(8)!.body = originalBody;
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.issues.get(8)!.body += '\nReadback changed'; });
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Delivery record readback mismatch');
  f.afterWrite();
  f.setState(f.state());
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true, closed: true });
  const state = f.state(); state.delivery!.sha = previousSha; state.delivery!.futureField = { retained: true }; f.setState(state);
  run('deliver', { pr: 17 }, actors.coordinator);
  expect(f.state().delivery).toMatchObject({ sha: candidateSha, futureField: { retained: true } });
});

it('keeps delivery successful when dependent discovery is unavailable', () => {
  run('task-result', { pr: 17, summary: 'Discovery outage candidate' });
  f.pull.draft = false;
  f.hook(endpoint => { if (endpoint.includes('/issues?')) throw new Error('Discovery unavailable'); });
  const result = run('deliver', { pr: 17 }, actors.coordinator);
  expect(f.state().delivery?.sha).toBe(candidateSha);
  expect(result.next).toContain('dependent promotion discovery deferred: Discovery unavailable');
  expect(result.next).toContain('make deliver PROJECT=sample ROLE=coordinator SESSION=director ISSUE=8 PR=17');
  f.hook();
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ discoveryError: null });
});

it.each([0, 1, 3])('bounds GitHub transport calls for result, review, decide and delivery (%s other PRs)', count => {
  f.ciSpy.mockRestore();
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
  const evidence = nativeCiEvidence();
  vi.mocked(child.spawnSync).mockReset().mockImplementation((_command, args) => {
    const endpoint = String(args!.at(-1));
    const payload = endpoint.endsWith('/pulls/17') ? f.pull : endpoint.includes('/workflows/') ? { total_count: 1, workflow_runs: [evidence.run] }
      : endpoint.includes('/jobs?') ? { total_count: 1, jobs: evidence.jobs } : evidence.run;
    return { status: 0, stdout: JSON.stringify(payload) } as ReturnType<typeof child.spawnSync>;
  });
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const writerChecks: number[] = [];
  const measure = (action: () => unknown) => {
    const before = vi.mocked(child.execFileSync).mock.calls.length;
    const spawned = vi.mocked(child.spawnSync).mock.calls.length;
    let line = '';
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(value => { line += String(value); return true; });
    githubProcess.withGithubCommand(() => { action(); });
    stderr.mockRestore();
    const calls = vi.mocked(child.execFileSync).mock.calls.slice(before).filter(call => call[0] === 'gh');
    writerChecks.push(calls.filter(call => call[1]?.[1] === 'user').length);
    for (const [index, call] of calls.entries()) {
      if (call[1]?.[1] === 'graphql' || !call[1]?.includes('PATCH') && !call[1]?.includes('POST')) continue;
      const next = calls[index + 1];
      expect(next[1]?.[0]).toBe('api');
      expect(next[1]?.[1]).toMatch(new RegExp('^' + call[1][1]));
      expect(next[1]).not.toContain('PATCH');
      expect(next[1]).not.toContain('POST');
    }
    expect(f.state().requests.every(receipt => receipt.command?.finishedAt && receipt.command.exit === 0)).toBe(true);
    const total = calls.length + vi.mocked(child.spawnSync).mock.calls.length - spawned;
    expect(line).toContain(`github calls: ${total}`);
    return total;
  };
  const result = measure(() => run('task-result', { pr: 17, summary: 'Done' }));
  assign();
  const reviewed = measure(() => review());
  assign('acceptor');
  const decided = measure(() => run('decide', { pr: 17, verdict: 'accept', notes: '## Checked\nAll criteria verified' }, actors.acceptor));
  f.pull.draft = false;
  f.config.projects.sample.githubReadiness!.stateLabels = labelSettings().stateLabels;
  f.pull.labels = [{ name: 'state:ready-to-deliver' }];
  const real = vi.mocked(child.execFileSync).getMockImplementation()!;
  const refreshCalls: string[] = [];
  vi.mocked(child.execFileSync).mockImplementation((...args) => {
    const endpoint = String(args[1]?.[1]);
    if (endpoint === 'graphql') {
      refreshCalls.push(endpoint);
      const query = JSON.parse(String(args[2]!.input)).query;
      if (query.startsWith('query')) {
        expect(query).toContain('pullRequests(first:100,states:OPEN)');
        expect(query).toContain('labels(first:10)');
        expect(query.match(/pageInfo\{hasNextPage\}/g)).toHaveLength(2);
        const limits = Array.from(String(query).matchAll(/first:(\d+)/g), match => Number(match[1]));
        expect(limits).toEqual([100, 10]);
        // GitHub's primary-cost estimate counts connection requests: one PR
        // connection plus one labels connection per PR, normalized by 100.
        expect(Math.max(1, Math.round((1 + limits[0]!) / 100))).toBeLessThanOrEqual(1);
        expect(limits[0]! * (1 + limits[1]!)).toBeLessThanOrEqual(1100);
      }
      return JSON.stringify({ data: query.startsWith('query') ? bulkLabels(count) : {} });
    }
    return real(...args);
  });
  const delivered = measure(() => run('deliver', { pr: 17 }, actors.coordinator));
  expect(refreshCalls).toHaveLength(count ? 2 : 1);
  expect({ result, reviewed, decided, delivered }).toEqual({ result: 30, reviewed: 35, decided: 35, delivered: 31 + (count ? 2 : 1) });
  expect(writerChecks.slice(1, 3)).toEqual([1, 1]);
});

it('reads back a standalone decision comment without a command observation', () => {
  publishReviewComment(readinessForIssue(f.config.projects.sample.githubReadiness!, 8), 17, candidateSha, 'approve', 'Independent evidence', 'standalone');
  expect(comments).toHaveLength(1);
});

it('retires receipts for another PR while reusing the current candidate observation', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  const otherPull = { ...f.pull, number: 18 };
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (!String(args?.[1]).endsWith('/pulls/18')) return transport(command, args, options);
    if (args?.includes('PATCH')) otherPull.body = JSON.parse(String((options as { input: string }).input)).body;
    return JSON.stringify(otherPull);
  });
  const seed = () => {
    const state = f.state();
    state.requests.push({ id: 'other-pr-' + state.requests.length, digest: 'a'.repeat(64), publication: { pr: 18, sha: previousSha, workCycle: 1, status: 'pending', error: null } });
    f.setState(state);
  };
  seed();
  review();
  expect(f.state().requests.find(r => r.id.startsWith('other-pr-'))!.publication!.status).toBe('superseded');
  seed();
  const settings = readinessForIssue(f.config.projects.sample.githubReadiness!, 8);
  const state = f.state();
  recordGithubDecision(f.config, actors.reviewer, { projectId: 'sample', issue: 8, requestId: 'other-decision', expectedVersion: state.version,
    action: 'record', assignmentId: state.decisionAssignments[0].id, purpose: 'review', pr: 18, sha: candidateSha, workCycle: 1, scope: state.decisionAssignments[0].scope,
    verdict: 'passed', evidence: [f.pull.html_url], reason: 'Independent other candidate' },
  { ci: new Map(), briefs: new Map(), candidate: observePr(settings, 17) });
  expect(f.state().requests.filter(r => r.id.startsWith('other-pr-')).every(r => r.publication!.status === 'superseded')).toBe(true);
});

it('finishes a persisted decision start with exit 2 when publication refuses', () => {
  run('task-result', { pr: 17, summary: 'Done' });
  assign();
  let refused = false;
  f.afterWrite(endpoint => {
    if (!refused && endpoint.endsWith('/issues/8') && f.state().requests.some(r => r.command?.verb === 'review')) {
      refused = true;
      throw new VerbRefusal('Body budget refused');
    }
  });
  expect(() => review()).toThrow('Body budget refused');
  const receipt = f.state().requests.findLast(r => r.command?.verb === 'review')!;
  expect(receipt.command).toMatchObject({ finishedAt: expect.any(String), exit: 2 });
});

it('refuses assignment during another actor command, shows stale recovery and permits finished history', () => {
  const state = f.state();
  const receipt = commandReceipt(actors.implementer, { verb: 'task-start', issue: 8, pr: null, head: null, alias: 'implementer-8', recovery: 'Repeat original task-start' }, {}, new Date(Date.now() - 31 * 60 * 1000).toISOString());
  state.requests.push(receipt); f.setState(state);
  expect(() => assign()).toThrow('stale: Repeat original task-start');
  receipt.command!.finishedAt = new Date().toISOString(); receipt.command!.exit = 0; f.setState(state);
  expect(assign().alias).toBe('reviewer-8');
});

it('preserves a refusal before the first receipt without manufacturing completion metadata', () => {
  f.issues.get(8)!.body = '## New task\n';
  f.config.projects.sample.githubReadiness!.metadataBudgetBytes = 1;
  expect(() => assign('implementer', 'new-owner')).toThrow(VerbRefusal);
  expect(f.issues.get(8)!.body).toBe('## New task\n');
});

it('enforces project NOTES overrides on meaning-only and raw decision commands before GitHub access', () => {
  configured(); assign();
  f.config.projects.sample.policy.decisionNotesCharacters = 8;
  vi.mocked(child.execFileSync).mockClear();
  expect(() => run('review', { pr: 17, verdict: 'approve', notes: '123456789' }, actors.reviewer)).toThrow('NOTES limit is 8');
  expect(vi.mocked(child.execFileSync)).not.toHaveBeenCalled();
  expect(() => recordGithubDecision(f.config, actors.reviewer, { projectId: 'sample', issue: 8, expectedVersion: f.state().version,
    requestId: 'bounded-notes', action: 'record', assignmentId: f.state().decisionAssignments.at(-1)!.id, purpose: 'review',
    pr: 17, sha: candidateSha, workCycle: 1, scope: ['REVIEW'], verdict: 'passed', evidence: ['https://example.com'], reason: '123456789' })).toThrow('NOTES limit is 8');
  expect(vi.mocked(child.execFileSync)).not.toHaveBeenCalled();
});

it('accepts configured NOTES above the historical default and preserves evidence through the normal publisher', () => {
  configured(); assign();
  f.config.projects.sample.policy.decisionNotesCharacters = 17000;
  const notes = 'x'.repeat(17000);
  run('review', { pr: 17, verdict: 'approve', notes }, actors.reviewer);
  expect(comments.at(-1)!.body).toContain(notes);
  expect(f.state().decisions.at(-1)!.reason).toBe(notes.slice(0, 500));
});

it('names conflicts explicitly when refusing delivery before merge or closure', () => {
  Object.assign(f.pull, { mergeable: false, mergeable_state: 'dirty' });
  run('task-result', { pr: 17, summary: 'Candidate with conflict' });
  f.pull.draft = false;
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('⚠ conflicts with main');
  expect(f.pull.merged).toBe(false);
  expect(f.issues.get(8)!.state).toBe('open');
});

it('refuses ordinary delivery while multiple blocking tasks are open and admits peers and reserve use', () => {
  f.config.projects.sample.priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true, useCapacityReserve: true }, 'high'];
  for (const number of [11, 12]) f.issues.get(number)!.labels = [{ name: 'priority:critical' }];
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => String(args?.[1]).includes('/issues?state=open') && !String(args?.[1]).includes('labels=')
    ? JSON.stringify([...f.issues.values()].filter(issue => issue.state === 'open')) : transport(command, args, options));
  run('task-result', { pr: 17, summary: 'Done' }); f.pull.draft = false;
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Delivery blocked by priority: #11, #12');
  expect(mergeCalls()).toHaveLength(0);
  f.issues.get(11)!.state = 'closed';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Delivery blocked by priority: #12');
  f.issues.get(12)!.labels = [{ name: 'priority:high' }];
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true });
});

it('allows two blocking peers to deliver independently and spend the reserve', () => {
  f.config.projects.sample.priorities = [{ name: 'critical', blocksOtherDeliveries: true, useCapacityReserve: true }];
  f.issues.get(8)!.labels.push({ name: 'priority:critical' });
  f.issues.get(11)!.labels.push({ name: 'priority:critical' });
  vi.mocked(githubProcess.githubCore).mockReturnValue({ remaining: 1, limit: 5000, resets_at: '2026-11-12T14:33:00Z' });
  expect(() => assign()).not.toThrow();
  run('task-result', { pr: 17, summary: 'Critical done' }); f.pull.draft = false;
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true });
});
