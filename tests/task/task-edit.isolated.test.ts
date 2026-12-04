import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { clearIssueFacts, editing as editFixture, execution, template, localizedEditing } from '../fixtures/task-edit-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { execFileSync } from 'node:child_process';
import * as files from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as commandLifecycle from '../../src/cli/command-receipt.js';
import * as bodyState from '../fixtures/github-update/legacy-issue-body.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { managedSection } from '../../src/cli/markdown-source.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import * as taskFixtures from '../fixtures/github-fixture.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';


vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const editing = () => editFixture('module-mock');

it('preserves existing receipts and evidence while recording task-edit across repeat edits and status reads', async () => {
  const s = editing();
  const state = taskFixtures.canonicalState();
  state.requests.push(commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'creation-thread' }, { verb: 'task-new', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Inspect the original creation request' }, { title: 'Task' }, state.updatedAt));
  state.progress = { sha: 'a'.repeat(40), reason: 'Previous result', next: 'Review', trigger: 'Ready', evidence: [], slices: [], at: state.updatedAt };
  state.decisions = [{ id: 'review', pr: 17, assignmentId: 'reviewer', purpose: 'review', role: 'reviewer', sessionId: 'independent', sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [state.issue], reason: 'Old approval', at: state.updatedAt, revokedAt: null }];
  s.f.setState(state);
  expect(() => s.run()).toThrow('wait for coordinator task-new');
  expect(s.f.calls.some(c => c.patch)).toBe(false);
  commandLifecycle.finishCommand(state.requests[0], state.updatedAt, 0);
  s.f.setState(state);
  const originalReceipt = s.f.state().requests[0];
  await assertBudget('edit assigned requirements', () => s.run(['--format', 'json']));
  const body = githubBodySchema.parse(JSON.parse(s.output[0])).body;
  const completed = s.f.state();
  const edit = completed.requests.at(-1)!;
  expect(edit.command).toMatchObject({ verb: 'task-edit', issue: 8, role: 'coordinator', sessionId: 'root', exit: 0, finishedAt: asymmetric.any(String) });
  expect(edit.command!.recovery).toBeUndefined();
  expect(body).toBe(`${execution}\n\n${body.slice(managedSection(body, bodyState.metadataStart, bodyState.metadataEnd)!.start, managedSection(body, bodyState.metadataStart, bodyState.metadataEnd)!.end)}\n\n${template}`);
  expect(completed).toMatchObject({ assignment: state.assignment, progress: state.progress, decisions: state.decisions });
  expect(completed.requests[0]).toEqual(originalReceipt);
  expect(completed.requirements.hash).toBe(state.requirements.hash);
  expect(completed.requirements.snapshot).toBeUndefined();
  expect(projectTaskStatus(s.f.config.githubReadiness!, 8)).toMatchObject({ requirementsCurrent: false });
  await s.run();
  expect(s.f.issues.get(8)!.body).toBe(body);
  expect(s.output[1]).toContain('task-edit updated #8');
});


it('dry runs validate references without writes and print the entire resulting body in both formats', async () => {
  const s = editing();
  files.writeFileSync(s.input, template.replaceAll('\n', '\r\n'));
  await s.run(['--dry-run']);
  await s.run(['--dry-run', '--format', 'json']);
  expect(s.output[0]).toContain('validated (dry run) #8');
  expect(JSON.parse(s.output[1])).toMatchObject({ issue: 8, dryRun: true, next: asymmetric.stringContaining('task-reconcile --config') });
  expect(s.output[0]).toContain(githubBodySchema.parse(JSON.parse(s.output[1])).body);
  expect(s.f.calls.every(call => !call.patch)).toBe(true);
});


it('rejects malformed selectors, identities and headers before any write', async () => {
  const { runTaskEdit } = await import('../../src/task/task-edit.js');
  const s = editing();
  for (const flag of ['config', 'role', 'session', 'issue']) {
    const at = s.args.indexOf(`--${flag}`);
    expect(() => s.run([], s.args.filter((_, i) => i !== at && i !== at + 1))).toThrow();
  }
  for (const [flag, value] of [['role', 'implementer'], ['role', 'reviewer'], ['issue', '0']]) {
    expect(() => s.run([], s.args.map((arg, i) => i === s.args.indexOf(`--${flag}`) + 1 ? value : arg))).toThrow();
  }
  for (const extra of [['extra'], ['--title', 'Wrong']]) expect(() => s.run(extra)).toThrow('requires');
  for (const source of ['Preamble\n' + template, template.replace('## In scope', '## Wrong'), template.replace('**AC-01**', '**AC-02**'), template.replace('- [ ]', '- [x]')]) {
    files.writeFileSync(s.input, source);
    expect(() => s.run()).toThrow();
  }
  expect(() => runTaskEdit({ config: s.path, project: 'foreign', role: 'coordinator', session: 'root', issue: '8', 'input-file': s.input, state: 'auto' }, ['task-edit'], () => {})).toThrow('repository');
  delete s.f.config.githubReadiness;
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run()).toThrow('repository');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});


it('refuses corrupt, duplicate and overlapping managed sections', () => {
  const s = editing();
  const original = s.f.issues.get(8)!.body;
  const overlap = original.replace(execution, execution.replace('<!-- project-24-7:execution:end -->', ''))
    .replace(bodyState.metadataEnd, bodyState.metadataEnd + '\n<!-- project-24-7:execution:end -->');
  for (const body of [original.replace(bodyState.metadataEnd, ''), original + '\n' + bodyState.metadataStart, overlap]) {
    s.f.issues.get(8)!.body = body;
    expect(() => s.run()).toThrow();
  }
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});


it('supports metadata without execution and language fallback', async () => {
  const s = editing();
  s.f.issues.get(8)!.body = s.f.issues.get(8)!.body.replace(execution, '');
  s.f.config.language = 'fr';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  await s.run(['--dry-run']);
  expect(s.output[0]).toContain(template);
});


it('stops on transport failure, concurrent modification, failed readback and wrong body writer without automatic retry', () => {
  const s = editing();
  s.f.hook((endpoint, patch) => { if (endpoint === 'user') s.f.issues.get(8)!.body += '\nConcurrent change'; if (patch) throw new Error('unexpected write'); });
  expect(() => s.run()).toThrow('changed before edit');
  s.f.hook();
  s.f.afterWrite(() => { s.f.issues.get(8)!.body += '\nExternal change'; });
  expect(() => s.run()).toThrow('Task edit readback mismatch');
  expect(s.f.calls.filter(call => call.patch)).toHaveLength(1);
  s.f.config.githubReadiness!.bodyWriter = 'another-writer';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run()).toThrow('sole body writer');
  for (const failure of [new Error('Network unavailable'), new GithubRateLimit('GitHub rate limit: 0 left, resets 14:33')]) {
    vi.mocked(execFileSync).mockImplementation(() => { throw failure; });
    expect(s.run).toThrow(failure);
  }
});


it('retains an optional Found in row when editing requirements', async () => {
  const s = editing();
  const withFinding = (body: string) => body.replace('## Problem / goal\n', '## Problem / goal\n\nFound in: #11\n');
  s.f.issues.get(8)!.body = withFinding(s.f.issues.get(8)!.body);
  files.writeFileSync(s.input, withFinding(template));
  expect(() => s.run()).toThrow('Input line "Found in: #11": the tool writes');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  files.writeFileSync(s.input, template);
  await s.run(['--format', 'json']);
  expect(githubBodySchema.parse(JSON.parse(s.output[0])).body.match(/^Found in:/gm)).toHaveLength(1);
  const base = s.args.filter((_, i) => i !== s.args.indexOf('--input-file') && i !== s.args.indexOf('--input-file') + 1);
  await s.run(['--dry-run'], base);
  expect(s.output[1]).toContain('Found in: #11');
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


it.each(['head', 'closed'])('persists retirement across an edit and later %s restoration', async reason => {
  const s = editing();
  const state = taskFixtures.pendingPublicationState('retired-edit');
  s.f.setState(state);
  if (reason === 'head') s.f.pull.head.sha = 'b'.repeat(40);
  else s.f.pull.state = 'closed';
  await s.run();
  const retired = s.f.state();
  expect(retired.requests[0].publication!.status).toBe('superseded');
  expect(retired.version).toBe(state.version + 2);
  s.f.pull.head.sha = 'a'.repeat(40); s.f.pull.state = 'open';
  await s.run();
  expect(s.f.state().requests[0].publication!.status).toBe('superseded');
});


it('sets exactly one state, preserves other labels and restricts leaving backlog to trusted supervisor', async () => {
  const s = editing();
  s.f.issues.get(8)!.labels = ['custom', 'ready', 'waiting'].map(name => ({ name }));
  await s.run(['--state', 'backlog']);
  expect(s.f.issues.get(8)!.labels.map(l => l.name)).toEqual(['custom', 'backlog']);
  await s.run(['--state', 'backlog']);
  const writes = s.f.calls.filter(c => c.patch).length;
  expect(() => s.run(['--state', 'auto'])).toThrow('Forbidden: task.backlog');
  expect(() => s.run()).toThrow('Forbidden: task.backlog');
  expect(() => s.run(['--state', 'waiting'])).toThrow('STATE must be');
  expect(s.f.calls.filter(c => c.patch)).toHaveLength(writes);
  const supervisorArgs = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'supervisor' : a);
  await s.run(['--state', 'auto', '--format', 'json'], supervisorArgs);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ labels: ['custom', 'ready'] });
  await s.run(['--state', 'auto'], supervisorArgs.filter((_, i) => i !== supervisorArgs.indexOf('--input-file') && i !== supervisorArgs.indexOf('--input-file') + 1));
  s.f.native.issues.get(8)!.blockedBy.nodes = [s.f.native.issues.get(11)!];
  files.writeFileSync(s.input, template.slice(template.indexOf('## ')));
  await s.run(['--state', 'auto']);
  expect(s.f.issues.get(8)!.labels.map(l => l.name)).toEqual(['custom', 'waiting']);
});

it('validates and applies short inline task requirements without a prose file', async () => {
  const s = editing();
  const args = s.args.toSpliced(s.args.indexOf('--input-file'), 2, '--text', template);
  await s.run(['--dry-run', '--format', 'json'], args);
  expect(JSON.parse(s.output[0])).toMatchObject({ issue: 8, dryRun: true, body: asymmetric.stringContaining('**AC-01**') });
  await s.run([], args);
  expect(s.f.issues.get(8)!.body).toContain(template);
});

it('accepts long inline requirements without retaining a copy in the task-edit receipt', async () => {
  const s = editing();
  const body = template.replace('New requirements.', "it's quoted ".repeat(310));
  const inline = s.args.toSpliced(s.args.indexOf('--input-file'), 2, '--text', body);
  const original = s.f.issues.get(8)!.body;
  await s.run(['--dry-run', '--format', 'json'], inline);
  expect(githubBodySchema.parse(JSON.parse(s.output[0])).body).toContain(body);
  expect(s.f.issues.get(8)!.body).toBe(original);
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  await s.run([], inline);
  expect(s.f.issues.get(8)!.body).toContain(body);
  const receipt = s.f.state().requests.at(-1)!;
  expect(receipt.command).toMatchObject({ verb: 'task-edit', exit: 0 });
  expect(JSON.stringify(receipt)).not.toContain("it's quoted");
});

it('binds task editing and backlog admission to capabilities after all roles are renamed', async () => {
  const s = editing();
  renameRoles(s.f.config);
  const actorAt = s.args.indexOf('--role') + 1;
  const args = s.args.map((value, index) => index === actorAt ? 'steward' : value);
  const persist = () => files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.issues.get(8)!.labels = [{ name: 'backlog' }];
  persist();
  await s.run(['--state', 'auto'], args);
  expect(s.f.issues.get(8)!.labels.map(label => label.name)).toContain('ready');
  s.f.config.roles.steward.permissions = ['github.update'];
  persist();
  expect(() => s.run([], args)).toThrow('Forbidden: task.edit');
});

it('requires explicit state and backlog capability for a renamed editor before any publication', async () => {
  const s = editing();
  renameRoles(s.f.config);
  s.f.config.roles.steward.permissions = ['github.update', 'task.edit'];
  const persist = () => files.writeFileSync(s.path, JSON.stringify(s.f.config));
  persist();
  s.f.issues.get(8)!.labels = [{ name: 'backlog' }];
  const stateAt = s.args.indexOf('--state');
  const args = s.args.filter((_, index) => index !== stateAt && index !== stateAt + 1)
    .map((value, index, selected) => index === selected.indexOf('--role') + 1 ? 'steward' : value);
  for (const flags of [[], ['--dry-run']]) {
    expect(() => s.run(flags, args)).toThrow('task-edit requires --state auto|backlog; current state: backlog');
    expect(s.f.calls.some(call => call.patch)).toBe(false);
    expect(s.f.state().requests).toHaveLength(0);
  }
  expect(() => s.run(['--state', 'auto'], args)).toThrow('Forbidden: task.backlog');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  await s.run(['--state', 'backlog', '--dry-run', '--format', 'json'], args);
  expect(JSON.parse(s.output.at(-1)!) as unknown).toHaveProperty('state', { from: 'backlog', to: 'backlog', reason: 'explicit --state backlog' });
  s.f.config.roles.steward.permissions.push('task.backlog');
  persist();
  await s.run(['--state', 'auto'], args);
  expect(s.f.issues.get(8)!.labels.map(label => label.name)).toContain('ready');
});

it('adopts existing issues using configured Russian headings', async () => {
  const s = localizedEditing('module-mock');
  clearIssueFacts(s);
  const { headings } = s;
  const russian = ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'].reduce((text, name, index) => text.replace(`## ${name}`, `## ${headings[index]}`), template);
  const original = `## History\nOld context\n\n${russian}\n## Discussion\nOther text`;
  s.f.issues.get(8)!.body = original;
  await s.run([], s.args.filter((_, index) => ![s.args.indexOf('--input-file'), s.args.indexOf('--input-file') + 1].includes(index)));
  const state = s.f.state();
  expect(state.requirements.snapshot).toBe(russian.trim());
  expect(s.f.issues.get(8)!.body).toBe(original);
});

it('adopts an unmanaged issue with a supplied template when headings are configured', async () => {
  const s = localizedEditing('module-mock');
  clearIssueFacts(s);
  const { headings } = s;
  s.f.issues.get(8)!.body = 'Existing external issue, without factory headings.';
  const withoutInput = s.args.filter((_, index) => ![s.args.indexOf('--input-file'), s.args.indexOf('--input-file') + 1].includes(index));
  expect(() => s.run([], withoutInput)).toThrow(`expected headings: ${headings.map(name => `## ${name}`).join(', ')}`);
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  await s.run();
  const state = s.f.state();
  expect(state.assignment).toBeNull();
  for (const heading of headings) expect(state.requirements.snapshot).toContain(`## ${heading}`);
  expect(state.requirements.snapshot).toContain('New requirements.');
  expect(s.f.issues.get(8)!.body).not.toContain('Existing external issue');
});
