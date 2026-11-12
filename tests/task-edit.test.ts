import { literalText } from './literal-text.js';
import * as bodyState from '../src/github-body.js';
import { GithubRateLimit } from '../src/github-process.js';
import { execFileSync } from 'node:child_process';
import * as files from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import * as commandLifecycle from '../src/command-receipt.js';
import { runCli } from '../src/cli.js';
import { managedSection } from '../src/markdown-source.js';
import { projectTaskStatus } from '../src/task-status.js';
import * as taskFixtures from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.restoreAllMocks(); });

const template = '| Field | Value |\n| --- | --- |\n| Parent | — |\n| Depends on | — |\n| Blocks | — |\n\n## Problem / goal\n\nNew requirements.\n\n## In scope\n\nSafe editing.\n\n## Out of scope\n\nMigration.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.\n';
const execution = '<!-- project-24-7:execution:start -->\r\nHistorical projection\r\n<!-- project-24-7:execution:end -->';

function editing() {
  const temp = temporaryDirectory('task-edit-');
  cleanups.push(() => temp.remove());
  const f = taskFixtures.githubFixture();
  const path = `${temp.path}/config.json`;
  const input = `${temp.path}/edit.md`;
  files.writeFileSync(path, JSON.stringify(f.config));
  files.writeFileSync(input, template);
  f.issues.get(8)!.body = `${execution}\n\n${bodyState.replaceBodyState(template.replace('New requirements.', 'Original requirements.'), f.state())}`;
  const setState = f.setState;
  f.setState = (state, body = f.issues.get(8)!.body) => setState(state, body);
  const output: string[] = [];
  const args = ['task-edit', '--config', path, '--project', 'sample', '--role', 'coordinator', '--session', 'root', '--issue', '8', '--input-file', input];
  const run = (extra: string[] = [], base = args) => runCli([...base, ...extra], text => output.push(text));
  return { f, path, input, output, args, run };
}

function interruptRequirementsPatch(s: ReturnType<typeof editing>, observe: () => void) {
  let writes = 0;
  s.f.hook((endpoint, patch) => {
    if (patch && endpoint.endsWith('/issues/8') && ++writes === 2) {
      observe();
      throw new Error('Requirement PATCH interrupted');
    }
  });
  expect(() => s.run()).toThrow('Requirement PATCH interrupted');
  s.f.hook();
  return s.f.state().requests.at(-1)!;
}

function changeAtWrite(s: ReturnType<typeof editing>, at: number, change: () => void) {
  let writes = 0;
  s.f.afterWrite(() => { if (++writes === at) change(); });
  return () => writes;
}

it('preserves existing receipts and evidence while recording task-edit across repeat edits and status reads', () => {
  const s = editing();
  const state = taskFixtures.canonicalState();
  state.requests.push(commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'creation-thread' }, { verb: 'task-new', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Inspect the original creation request' }, { title: 'Task' }, state.updatedAt));
  state.progress = { sha: 'a'.repeat(40), reason: 'Previous result', next: 'Review', trigger: 'Ready', evidence: [], slices: [], at: state.updatedAt };
  state.decisions = [{ id: 'review', pr: 17, assignmentId: 'reviewer', purpose: 'review', role: 'reviewer', sessionId: 'independent', sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [state.issue], reason: 'Old approval', at: state.updatedAt, revokedAt: null }];
  s.f.issues.get(8)!.body = bodyState.replaceBodyState(s.f.issues.get(8)!.body, state);
  expect(() => s.run()).toThrow('wait for coordinator task-new');
  expect(s.f.calls.some(c => c.patch)).toBe(false);
  commandLifecycle.finishCommand(state.requests[0], state.updatedAt, 0);
  s.f.issues.get(8)!.body = bodyState.replaceBodyState(s.f.issues.get(8)!.body, state);
  s.run(['--format', 'json']);
  const body = JSON.parse(s.output[0]).body;
  const completed = bodyState.readBodyState(body, state.issue)!;
  const edit = completed.requests.at(-1)!;
  expect(edit.command).toMatchObject({ verb: 'task-edit', issue: 8, role: 'coordinator', sessionId: 'root', exit: 0, finishedAt: expect.any(String) });
  expect(edit.command!.recovery).toBeUndefined();
  expect(body).toBe(`${execution}\n\n${body.slice(managedSection(body, bodyState.metadataStart, bodyState.metadataEnd)!.start, managedSection(body, bodyState.metadataStart, bodyState.metadataEnd)!.end)}\n\n${template}`);
  expect({ ...completed, version: state.version, updatedAt: state.updatedAt, requests: completed.requests.slice(0, -1) }).toEqual(state);
  expect(projectTaskStatus(s.f.config.projects.sample.githubReadiness!, 8)).toMatchObject({ requirementsCurrent: false });
  s.run();
  expect(s.f.issues.get(8)!.body).toBe(body);
  expect(s.output[1]).toContain('task-edit updated #8');
});

it('dry runs validate references without writes and print the entire resulting body in both formats', () => {
  const s = editing();
  files.writeFileSync(s.input, template.replaceAll('\n', '\r\n'));
  s.run(['--dry-run']);
  s.run(['--dry-run', '--format', 'json']);
  expect(s.output[0]).toContain('validated (dry run) #8');
  expect(JSON.parse(s.output[1])).toMatchObject({ issue: 8, dryRun: true, next: expect.stringContaining('make task-reconcile PROJECT=sample ROLE=<owner-role> SESSION=<assigned-thread> ISSUE=8') });
  expect(s.output[0]).toContain(JSON.parse(s.output[1]).body);
  expect(s.f.calls.every(call => !call.patch)).toBe(true);
});

it('rejects malformed selectors, identities and headers before any write', () => {
  const s = editing();
  for (const flag of ['config', 'project', 'role', 'session', 'input-file', 'issue']) {
    const at = s.args.indexOf(`--${flag}`);
    expect(() => s.run([], s.args.filter((_, i) => i !== at && i !== at + 1))).toThrow();
  }
  for (const [flag, value] of [['role', 'implementer'], ['role', 'observer'], ['project', 'unknown'], ['issue', '0']]) {
    expect(() => s.run([], s.args.map((arg, i) => i === s.args.indexOf(`--${flag}`) + 1 ? value : arg))).toThrow();
  }
  for (const extra of [['extra'], ['--title', 'Wrong']]) expect(() => s.run(extra)).toThrow('requires');
  for (const source of [template.replace('Field', 'Wrong'), template.replace('| Parent |', '| Wrong |'), template.replace('| Parent | — |', '| Parent | —'), template.slice(0, template.indexOf('| Parent')), template.replace('**AC-01**', '**AC-02**'), template.replace('| Blocks | — |', '| Blocks | #11,#11 |')]) {
    files.writeFileSync(s.input, source);
    expect(() => s.run()).toThrow();
  }
  delete s.f.config.projects.sample.githubReadiness;
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run()).toThrow('repository');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});

it('refuses absent, corrupt, duplicate and overlapping managed sections', () => {
  const s = editing();
  const original = s.f.issues.get(8)!.body;
  for (const body of [template, original.replace(bodyState.metadataEnd, ''), original + '\n' + bodyState.metadataStart, original.replace('"schemaVersion": 1', '"schemaVersion": 9'), original.replace(execution, '').replace(bodyState.metadataEnd, execution + '\n' + bodyState.metadataEnd)]) {
    s.f.issues.get(8)!.body = body;
    expect(() => s.run()).toThrow();
  }
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});

it('supports metadata without execution and language fallback', () => {
  const s = editing();
  s.f.issues.get(8)!.body = s.f.issues.get(8)!.body.replace(execution, '');
  s.f.config.projects.sample.language = 'fr';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.run(['--dry-run']);
  expect(s.output[0]).toContain(template);
});

it('stops on transport failure, concurrent modification, failed readback and wrong body writer without automatic retry', () => {
  const s = editing();
  s.f.hook((endpoint, patch) => { if (endpoint === 'user') s.f.issues.get(8)!.body += '\nConcurrent change'; if (patch) throw new Error('unexpected write'); });
  expect(() => s.run()).toThrow('changed before edit');
  s.f.hook();
  s.f.afterWrite(() => { s.f.issues.get(8)!.body += '\nExternal change'; });
  expect(() => s.run()).toThrow('start readback mismatch');
  expect(s.f.calls.filter(call => call.patch)).toHaveLength(1);
  s.f.config.projects.sample.githubReadiness!.bodyWriter = 'another-writer';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run()).toThrow('sole body writer');
  vi.mocked(execFileSync).mockImplementation(command => { if (command === 'flock') return ''; throw new Error('Network unavailable'); });
  expect(() => s.run()).toThrow('Network unavailable');
  const limited = new GithubRateLimit('GitHub rate limit: 0 left, resets 14:33');
  vi.mocked(execFileSync).mockImplementation(command => { if (command === 'flock') return ''; throw limited; });
  expect(() => s.run()).toThrow(limited);
});

it('retains an optional Found in row when editing requirements', () => {
  const s = editing();
  const withFinding = (body: string) => body.replace('| Blocks | — |', '| Blocks | — |\n| Found in | #11 |');
  s.f.issues.get(8)!.body = withFinding(s.f.issues.get(8)!.body);
  files.writeFileSync(s.input, withFinding(template));
  s.run(['--dry-run']);
  expect(s.output[0]).toContain('| Found in | #11 |');
});

it('refuses edits during another publication before any write and names its owner', () => {
  const s = editing();
  const state = taskFixtures.pendingPublicationState('pending-result');
  s.f.setState(state, taskFixtures.canonicalText);
  const before = s.f.issues.get(8)!.body;
  expect(() => s.run(['--format', 'json'])).toThrow(/pending-result.*implementer/);
  expect(s.f.issues.get(8)!.body).toBe(before);
  expect(s.output).toEqual([]);
});

it.each(['head', 'closed'])('persists retirement across an edit and later %s restoration', reason => {
  const s = editing();
  const state = taskFixtures.pendingPublicationState('retired-edit');
  s.f.setState(state);
  if (reason === 'head') s.f.pull.head.sha = 'b'.repeat(40);
  else s.f.pull.state = 'closed';
  s.run();
  const retired = s.f.state();
  expect(retired.requests[0].publication!.status).toBe('superseded');
  expect(retired.version).toBe(state.version + 2);
  s.f.pull.head.sha = 'a'.repeat(40); s.f.pull.state = 'open';
  s.run();
  expect(s.f.state().requests[0].publication!.status).toBe('superseded');
});

it('sets exactly one state, preserves other labels and restricts leaving backlog to trusted root', () => {
  const s = editing();
  s.f.issues.get(8)!.labels = ['custom', 'ready', 'waiting'].map(name => ({ name }));
  s.run(['--state', 'backlog']);
  expect(s.f.issues.get(8)!.labels.map(l => l.name)).toEqual(['custom', 'backlog']);
  s.run(['--state', 'backlog']);
  const writes = s.f.calls.filter(c => c.patch).length;
  expect(() => s.run(['--state', 'auto'])).toThrow('Only root may leave backlog');
  expect(() => s.run()).toThrow('Only root may leave backlog');
  expect(() => s.run(['--state', 'waiting'])).toThrow('STATE must be');
  expect(s.f.calls.filter(c => c.patch)).toHaveLength(writes);
  const rootArgs = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'root' : a);
  s.run(['--state', 'auto', '--format', 'json'], rootArgs);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ labels: ['custom', 'ready'] });
  s.run(['--state', 'auto'], rootArgs.filter((_, i) => i !== rootArgs.indexOf('--input-file') && i !== rootArgs.indexOf('--input-file') + 1));
  s.f.issues.get(8)!.body = s.f.issues.get(8)!.body.replace('| Depends on | — |', '| Depends on | #11 |');
  files.writeFileSync(s.input, template.slice(template.indexOf('## ')));
  s.run(['--state', 'auto']);
  expect(s.f.issues.get(8)!.labels.map(l => l.name)).toEqual(['custom', 'waiting']);
});

it.each([1, 2])('refuses concurrent label changes at write %s', failAt => {
  const s = editing();
  changeAtWrite(s, failAt, () => { s.f.issues.get(8)!.labels = []; });
  expect(() => s.run()).toThrow(failAt === 1 ? 'changed before edit completion' : 'readback mismatch');
});

it('promotes a newly created backlog issue without managed assignment metadata using state-only root edit', () => {
  const s = editing();
  s.f.issues.get(8)!.body = execution + '\n\n' + template;
  s.f.issues.get(8)!.labels = [{ name: 'backlog' }];
  const args = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'root' : a)
    .filter((_, i) => i !== s.args.indexOf('--input-file') && i !== s.args.indexOf('--input-file') + 1);
  s.run(['--state', 'auto', '--dry-run', '--format', 'json'], args);
  expect(JSON.parse(s.output.at(-1)!).next).toBe('Coordinator may assign task #8');
  expect(s.f.calls.some(c => c.patch)).toBe(false);
  s.run(['--state', 'auto'], args);
  expect(s.f.state().requirements.snapshot).toBe(template.trim());
  expect(s.f.state().requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', exit: 0 });
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
});

it('publishes literal text from the input file without interpreting its contents', () => {
  const s = editing();
  files.writeFileSync(s.input, template.replace('New requirements.', literalText));
  s.run();
  expect(s.f.issues.get(8)!.body).toContain(literalText);
});

it('persists the start before requirement edits and resumes the same receipt after interruption', () => {
  const s = editing();
  const started = interruptRequirementsPatch(s, () => {
    expect(s.f.state().requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', finishedAt: null, exit: null });
    expect(s.f.state().requests.at(-1)!.command!.recovery).toContain(`INPUT='${s.input}'`);
    expect(s.f.issues.get(8)!.body).not.toContain('New requirements.');
  });
  s.run();
  const completed = s.f.state().requests.at(-1)!;
  expect(completed.id).toBe(started.id);
  expect(completed.command!.startedAt).toBe(started.command!.startedAt);
  expect(completed.command).toMatchObject({ exit: 0, finishedAt: expect.any(String) });
  expect(s.f.state().requests).toHaveLength(1);
});

it.each([2, 3])('keeps uncertain edit/completion readback recoverable at write %s', failAt => {
  const s = editing();
  const writes = changeAtWrite(s, failAt, () => { s.f.issues.get(8)!.body += '\nConcurrent update'; });
  expect(() => s.run()).toThrow(failAt === 2 ? 'Task edit readback mismatch' : 'completion readback mismatch');
  expect(writes()).toBe(failAt);
  s.f.afterWrite();
  s.run();
  expect(s.f.state().requests).toHaveLength(failAt === 2 ? 1 : 2);
  expect(s.f.state().requests.at(-1)!.command!.exit).toBe(0);
});

it('refuses a concurrent metadata change after persisting command start', () => {
  const s = editing();
  let reads = 0;
  s.f.hook((endpoint, patch) => {
    if (endpoint.endsWith('/issues/8') && !patch && ++reads === 4) {
      const state = s.f.state();
      state.version++;
      s.f.setState(state);
    }
  });
  expect(() => s.run()).toThrow('changed before edit completion');
});

it('starts a new A to B to A transition and resumes an interrupted restoring PATCH', () => {
  const s = editing();
  vi.useFakeTimers();
  cleanups.push(() => vi.useRealTimers());
  vi.setSystemTime('2026-11-11T14:01:00Z');
  s.run();
  const first = s.f.state().requests.at(-1)!;
  files.writeFileSync(s.input, template.replace('New requirements.', 'Requirements B.'));
  vi.setSystemTime('2026-11-11T14:02:00Z');
  s.run();
  const earlier = s.f.state().requests;
  files.writeFileSync(s.input, template);
  vi.setSystemTime('2026-11-11T14:03:00Z');
  const restoring = interruptRequirementsPatch(s, () => {
    const status = projectTaskStatus(s.f.config.projects.sample.githubReadiness!, 8);
    expect(status.commands.at(-1)).toMatchObject({ summary: 'in flight: coordinator task-edit since 14:03', finishedAt: null, exit: null });
    expect(s.f.issues.get(8)!.body).toContain('Requirements B.');
  });
  expect(restoring.id).not.toBe(first.id);
  expect(s.f.state().requests.slice(0, 2)).toEqual(earlier);
  vi.setSystemTime('2026-11-11T14:04:00Z');
  s.run(['--format', 'json']);
  const completed = s.f.state().requests.at(-1)!;
  expect(completed.id).toBe(restoring.id);
  expect(completed.command).toMatchObject({ startedAt: '2026-11-11T14:03:00.000Z', finishedAt: '2026-11-11T14:04:00.000Z', exit: 0 });
  expect(s.f.state().requests).toHaveLength(3);
  expect(JSON.parse(s.output.at(-1)!).body).toContain('New requirements.');
});

it('resumes an unfinished task-edit receipt saved before transition identities were introduced', () => {
  const s = editing();
  const state = s.f.state();
  const legacy = commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'root' },
    { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Repeat original edit' },
    { requirements: template }, '2026-11-11T14:00:00.000Z');
  state.requests.push(legacy);
  s.f.setState(state);
  s.run();
  expect(s.f.state().requests).toHaveLength(1);
  expect(s.f.state().requests[0]).toMatchObject({ id: legacy.id, command: { startedAt: '2026-11-11T14:00:00.000Z', finishedAt: expect.any(String), exit: 0 } });
});

it('refuses an impossible requested edit before any receipt or requirements PATCH', () => {
  const s = editing();
  const original = s.f.issues.get(8)!.body;
  files.writeFileSync(s.input, template.replace('New requirements.', 'x'.repeat(59000)));
  expect(() => s.run()).toThrow('60000-byte target');
  expect(s.f.calls.filter(call => call.patch)).toHaveLength(0);
  expect(s.f.issues.get(8)!.body).toBe(original);
  expect(s.f.state().requests).toEqual([]);
  expect(s.output).toEqual([]);
});

it('prunes for the requested edit before saving the start receipt', () => {
  const s = editing();
  const state = s.f.state();
  state.requests = Array.from({ length: 20 }, (_, index) => ({ id: `old-${index}`, digest: 'a'.repeat(64), publication: null, operation: JSON.stringify({ historical: 'x'.repeat(1000) }) }));
  s.f.setState(state);
  files.writeFileSync(s.input, template.replace('New requirements.', 'x'.repeat(40000)));
  const saved: string[] = [];
  s.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) saved.push(s.f.issues.get(8)!.body);
  });
  s.run();
  expect(saved).toHaveLength(3);
  for (const body of saved) expect(Buffer.byteLength(body)).toBeLessThanOrEqual(60000);
  const started = bodyState.readBodyState(saved[0], state.issue)!;
  expect(started.requests.length).toBeLessThan(21);
  expect(started.requests.at(-1)!.command).toMatchObject({ finishedAt: null, exit: null });
  expect(s.f.state().requests.at(-1)!.command).toMatchObject({ finishedAt: expect.any(String), exit: 0 });
});

it('keeps state transitions distinct and retries an interrupted backlog request with its original state', () => {
  const s = editing();
  const rootArgs = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'root' : a);
  const run = (state: string) => s.run(['--state', state], rootArgs);
  run('auto');
  let writes = 0;
  s.f.hook((endpoint, patch) => {
    if (patch && endpoint.endsWith('/issues/8') && ++writes === 2) throw new Error('State PATCH interrupted');
  });
  expect(() => run('backlog')).toThrow('State PATCH interrupted');
  const started = s.f.state().requests.at(-1)!;
  expect(started.command!.recovery).toContain("STATE='backlog'");
  s.f.hook();
  run('backlog');
  expect(s.f.state().requests.at(-1)!.id).toBe(started.id);
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'backlog' }]);
  run('auto');
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  expect(s.f.state().requests).toHaveLength(3);
});

it('does not reuse a legacy auto receipt for an explicit backlog edit', () => {
  const s = editing();
  const state = s.f.state();
  state.requests.push(commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'root' },
    { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Repeat original auto edit' },
    { requirements: template }, '2026-11-11T14:00:00.000Z'));
  s.f.setState(state);
  s.run(['--state', 'backlog']);
  expect(s.f.state().requests).toHaveLength(2);
  expect(s.f.state().requests[0].command!.finishedAt).toBeNull();
  expect(s.f.state().requests[1].command!.exit).toBe(0);
});

it.each([true, false])('edits never-assigned creation metadata with header=%s and preserves references', header => {
  const s = editing();
  const state = s.f.state();
  state.assignment = null;
  state.binding = null;
  state.progress = null;
  s.f.setState(state);
  files.writeFileSync(s.input, header ? template : template.slice(template.indexOf('## ')));
  s.run(['--format', 'json']);
  expect(s.f.state().assignment).toBeNull();
  expect(JSON.parse(s.output[0]).next).toBe('Coordinator may assign task #8');
  expect(s.f.issues.get(8)!.body).toContain(template);
});

it('refuses a mismatching input header and missing existing header without writes', () => {
  const s = editing();
  files.writeFileSync(s.input, template.replace('| Parent | — |', '| Parent | #11 |'));
  expect(() => s.run()).toThrow('must match');
  s.f.issues.get(8)!.body = s.f.issues.get(8)!.body.replace(template.replace('New requirements.', 'Original requirements.'), template.slice(template.indexOf('## ')));
  const before = s.f.issues.get(8)!.body;
  expect(() => s.run()).toThrow('lacks header');
  expect(s.f.issues.get(8)!.body).toBe(before);
});

it('preserves unexpected failures rather than relabeling them as input refusals', () => {
  const s = editing();
  const failure = new TypeError('Internal edit failure');
  s.f.hook(() => { throw failure; });
  expect(() => s.run()).toThrow(failure);
});

it('uses project labels and input limits while editing existing tasks', () => {
  const s = editing();
  const policy = s.f.config.projects.sample.policy;
  Object.assign(policy, { taskReadyLabel: 'available', taskWaitingLabel: 'dependent', taskBacklogLabel: 'later' });
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.config.projects.sample.priorities = ['urgent'];
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.run(['--dry-run', '--priority', 'urgent', '--format', 'json']);
  expect(JSON.parse(s.output.at(-1)!).labels).toEqual(['ready', 'available', 'priority:urgent']);
  policy.taskInputBytes = 5;
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run(['--dry-run'])).toThrow('Task input exceeds 5 bytes');
});

it('accepts canonical label casing on edit readback and reuses a completed case-only retry', () => {
  const s = editing();
  s.f.config.projects.sample.policy.taskReadyLabel = 'Ready';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.afterWrite(() => { for (const label of s.f.issues.get(8)!.labels) label.name = label.name.toLowerCase(); });
  s.run();
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  const requests = s.f.state().requests.length;
  s.run();
  expect(s.f.state().requests).toHaveLength(requests);
});

it('replaces every priority label, retains unrelated labels and recovers a priority-only retry', () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  task.labels = [{ name: 'ready' }, { name: 'Priority:Low' }, { name: 'PRIORITY:legacy' }, { name: 'priority:HIGH' }, { name: 'custom' }];
  const args = s.args.filter((_, i) => ![s.args.indexOf('--input-file'), s.args.indexOf('--input-file') + 1].includes(i));
  const before = task.body;
  expect(() => s.run(['--priority', 'urgent'], args)).toThrow('PRIORITY must be');
  expect(s.f.calls).toHaveLength(0);
  let writes = 0;
  s.f.hook((_endpoint, patch) => { if (patch && ++writes === 2) throw new Error('Priority patch interrupted'); });
  expect(() => s.run(['--priority', 'medium', '--format', 'json'], args)).toThrow('Priority patch interrupted');
  s.f.hook();
  s.run(['--priority', 'medium', '--format', 'json'], args);
  expect(task.labels.map(label => label.name).sort()).toEqual(['custom', 'priority:medium', 'ready']);
  expect(JSON.parse(s.output[0]).body).not.toBe(before);
  const count = s.f.state().requests.length;
  s.run(['--priority', 'medium'], args);
  expect(s.f.state().requests).toHaveLength(count);
  s.run(['--priority', 'low'], args);
  expect(task.labels).toEqual([{ name: 'custom' }, { name: 'ready' }, { name: 'priority:low' }]);
});

it('accepts GitHub label capitalization on readback and reuses the completed edit receipt', () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  s.f.afterWrite(() => {
    task.labels = task.labels.map(label => label.name === 'priority:medium' ? { name: 'Priority:MeDiUm' } : label);
  });
  s.run(['--priority', 'medium']);
  expect(task.labels.map(label => label.name)).toEqual(['ready', 'Priority:MeDiUm']);
  const requests = s.f.state().requests.length;
  s.run(['--priority', 'medium']);
  expect(s.f.state().requests).toHaveLength(requests);
  expect(task.labels.map(label => label.name)).toEqual(['ready', 'Priority:MeDiUm']);
});
