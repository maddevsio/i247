import { assign, configured, data, decide, fixtureFile, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as child from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import * as ownerCli from '../../src/cli/cli.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prCheck, prStatus } from '../../src/pr/pr-status.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';


it('preserves exact-SHA CI readiness when the observed PR has no branch name', () => {
  verbState.f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'Native candidate CI', source: 'ci', next: 'Observe configured checks', requiredForDelivery: true });
  run('task-impl', { pr: 17, summary: 'Verified candidate' });
  Reflect.deleteProperty(verbState.f.pull.head, 'ref');
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  expect(prCheck(settings, 17).ci).toMatchObject({ state: 'verified-green', sha: data.candidateSha, ref: '', ref_url: null, command: null });
});


it('refuses assignment and acceptance until earlier review is published and passed for the same head', () => {
  configured();
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  assign(); review('changes');
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  review(); assign('acceptor');
  verbState.f.pull.head.sha = data.previousSha;
  run('task-impl', { pr: 17, summary: 'New head verified' });
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  expect(() => decide()).toThrow('Earlier decision review');
  verbState.f.pull.head.sha = data.candidateSha;
  run('task-impl', { pr: 17, summary: 'Original head restored' });
  expect(assign('acceptor').alias).toBe('acceptor-8');
  expect(decide()).toMatchObject({ result: { status: 'published' } });
});


it.each(['clean', 'resolution', 'unavailable', 'missing base', 'disabled'])('gates later decisions on proven review carry-over after a base merge: %s', mode => {
  const settings = configured();
  assign(); review(); assign('acceptor');
  const reviewId = verbState.f.state().decisions[0].id;
  const base = 'c'.repeat(40);
  verbState.f.pull.head.sha = data.previousSha;
  verbState.f.pull.base.sha = base;
  if (mode === 'missing base') Reflect.deleteProperty(verbState.f.pull, 'base');
  if (mode === 'disabled') settings.decisions!.review.carryOverOnBaseMerge = false;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    if (mode === 'unavailable') throw new Error('Missing Git objects');
    if (args!.includes('--remerge-diff')) return mode === 'resolution' ? 'resolution diff' : '';
    if (args![0] === 'show') return `${data.candidateSha} ${base}`;
    return base;
  });
  run('task-impl', { pr: 17, summary: 'Merged candidate verified' });
  const status = prStatus(readinessForIssue({ ...settings, root: verbState.f.config.root }, 8), observePr(readinessForIssue(settings, 8), 17));
  expect(status.rows.find(row => row.id === 'REVIEW')!.verdict).toBe(mode === 'clean' ? 'passed' : 'unknown');
  if (mode === 'clean') {
    expect(assign('acceptor').alias).toBe('acceptor-8');
    expect(decide()).toMatchObject({ result: { status: 'published' } });
    expect(verbState.f.state().decisions.at(-1)).toMatchObject({ purpose: 'acceptance', sha: data.previousSha });
  } else {
    expect(() => assign('acceptor')).toThrow('Earlier decision review');
    expect(() => decide()).toThrow('Earlier decision review');
  }
  expect(verbState.f.state().decisions.filter(decision => decision.purpose === 'review')).toEqual([
    expect.objectContaining({ id: reviewId, sha: data.candidateSha }),
  ]);
});


it('refuses other writers during a pending result and permits the owning command retry', () => {
  configured();
  verbState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Unavailable'); });
  expect(() => run('task-impl', { pr: 17, summary: 'Candidate' })).toThrow('Publication pending');
  const pending = verbState.f.state().requests.at(-1)!.id;
  for (const [command, fields, actor] of [
    ['task-assign', { targetRole: 'reviewer', targetSession: 'reviewer' }, data.actors.coordinator],
    ['task-release', { targetRole: 'implementer' }, data.actors.coordinator],
    ['task-start', {}, data.actors.implementer],
    ['deliver', { pr: 17 }, data.actors.coordinator],
    ['task-ready', {}, data.actors.coordinator],
  ] as const) expect(() => run(command, fields, actor)).toThrow(pending);
  verbState.f.hook();
  expect(run('task-impl', { pr: 17, summary: 'Candidate' })).toMatchObject({ result: { status: 'published' } });
});

it('reports unsupported headings and recovers the existing candidate after the PR body is corrected', async () => {
  const f = verbState.f;
  const original = f.pull.body;
  const sectionBody = 'Operator instructions that must stay in the PR body';
  f.pull.body += `\n## Supervisor risks 1–10 ##\n\n${sectionBody}\n\nOperator backstop ##\n===\n\n${sectionBody}\n`;
  const malformed = f.pull.body;
  const headings = 'unsupported headings: "Supervisor risks 1–10", "Operator backstop ##"';
  const statusArgs = ['--config', fixtureFile.path, '--issue', '8', '--pr', '17', 'pr-status'];
  const output: string[] = [];
  const showStatus = async () => {
    await ownerCli.runCli(statusArgs, value => output.push(value));
    return output.pop()!;
  };
  expect(await showStatus()).toContain('retry from the authorized publisher’s session');

  const submit = () => run('task-impl', { pr: 17, summary: 'Candidate' });
  expect(submit).toThrow(`${headings}. Move the sections to Notes or an issue comment; canonical result preserved. Rerun the original command unchanged from the publisher’s assigned session`);
  const state = f.state();
  const receipt = state.requests.find(r => r.command?.verb === 'task-impl')!;
  expect(receipt.publication).toMatchObject({ status: 'pending', sha: data.candidateSha });
  expect(receipt.publication!.error).toContain(headings);
  expect(receipt.publication!.error).not.toContain(sectionBody);
  const pendingStatus = await showStatus();
  expect(pendingStatus).toContain(headings);
  expect(pendingStatus).toContain(`rerun the original command unchanged from the publisher’s assigned session (requestId=${receipt.id})`);
  expect(pendingStatus).not.toContain(sectionBody);
  expect(f.pull.body).toBe(malformed);
  const prWrites = () => f.calls.filter(call => call.patch && call.endpoint.endsWith('/pulls/17'));
  expect(prWrites()).toHaveLength(0);

  f.pull.body = original;
  expect(submit()).toMatchObject({ requestId: receipt.id, result: { status: 'published', head: data.candidateSha } });
  const { reason, outcomes, ...candidate } = state.progress!;
  expect(f.state().progress).toMatchObject({ ...candidate, outcomes: outcomes?.map(({ id, verdict, evidence }) => ({ id, verdict, evidence })) });
  expect(f.pull.body).toContain(reason);
  expect(f.state().requests).toHaveLength(state.requests.length);
  expect(f.state().requests.find(r => r.id === receipt.id)?.publication).toMatchObject({ status: 'published', sha: data.candidateSha, error: null });
  expect(prWrites()).toHaveLength(1);
  submit();
  expect(prWrites()).toHaveLength(1);
});


it.each(['review', 'decide', 'task-impl'])('keeps a failed %s invocation bound to its original head across CLI restart', async command => {
  configured();
  if (command !== 'task-impl') assign();
  const directory = temporaryDirectory('bound-retry-');
  const notes = path.join(directory.path, 'notes.md');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(notes, 'Reviewed original head');
  fs.writeFileSync(config, JSON.stringify(verbState.f.config));
  const argv = ['--config', config, '--role', command === 'task-impl' ? 'implementer' : 'reviewer',
    '--session', command === 'task-impl' ? data.actors.implementer.sessionId : data.actors.reviewer.sessionId,
    '--issue', '8', '--pr', '17', '--format', 'json',
    ...(command === 'task-impl' ? ['--summary', 'Verified original head'] : ['--verdict', 'approve', '--notes', notes]), command];
  verbState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Unavailable'); });
  expect(() => ownerCli.runCli(argv, () => {})).toThrow('Publication pending');
  const retained = verbState.f.state();
  verbState.f.hook(); verbState.f.pull.head.sha = data.previousSha;
  let refusal: unknown;
  try { await ownerCli.runCli(argv, () => {}); } catch (error) { refusal = error; }
  expect(refusal).toBeInstanceOf(ownerVerbRefusal.VerbRefusal);
  expect((refusal as Error).message).toBe(`head changed since the original request (${data.candidateSha} → ${data.previousSha}); ${command === 'task-impl' ? 're-check the new head' : 'wait for task-impl on it (task-status), then review that SHA'}`);
  expect(verbState.f.state()).toEqual(retained);
  expect(verbState.comments).toEqual([]);
  verbState.f.pull.head.sha = data.candidateSha;
  const output: string[] = [];
  await ownerCli.runCli(argv, value => output.push(value));
  expect(JSON.parse(output[0])).toHaveProperty('result.status', 'published');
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
