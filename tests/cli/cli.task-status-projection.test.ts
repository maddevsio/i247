import { scopedConfigFile } from '../fixtures/fixture.js';
import { assignment, body, comment, install, now, observations, progress, requirements, root, settings, status } from '../fixtures/task-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { commandReceipt, finishCommand } from '../../src/cli/command-receipt.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import * as taskOutput from '../../src/task/render-task-status.js';
import * as projection from '../../src/task/task-status.js';
import { dependencyHeader as header } from '../fixtures/dependency-fixture.js';
import * as githubFixtures from '../fixtures/github-fixture.js';

const fixtureFile = scopedConfigFile();


  it('rejects malformed marked records, forged snapshots and kind mismatches while ignoring unrelated/untrusted prose', () => {
    observations.records.push({ ...comment(2, progress()), body: 'ordinary comment, not a record' }, comment(3, progress(), 'untrusted'));
    expect(status().progress).toBeNull();
    const base = comment(4, progress());
    for (const content of [base.body+'\n<!-- project-24-7:assignment:v1 -->', '<!-- project-24-7:assignment:v1 -->', base.body.replace('```json', '```text')]) {
      observations.records = [comment(1, assignment), { ...base, body: content }];
      expect(status).toThrow('Malformed canonical');
    }
    observations.records = [comment(1, { ...assignment, requirements: { ...requirements, hash: '0'.repeat(64) } })];
    expect(status).toThrow('Invalid requirements');
    observations.records = [{ ...base, body: base.body.replace(':worker-progress:', ':assignment:') }];
    expect(status).toThrow('marker/kind mismatch');
    observations.records = [comment(2, { ...progress(), slices: [...progress().slices, progress().slices[0]] })];
    expect(status).toThrow('Duplicate progress');
    vi.mocked(execFileSync).mockReturnValue('{}');
    expect(status).toThrow();
    install();
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    vi.mocked(execFileSync).mockImplementation((...args) => args[1]![1].endsWith('/issues/8') ? JSON.stringify({ number: 9, title: '', body, html_url: root, updated_at: now, state: 'open', labels: [] }) : implementation(...args));
    expect(status).toThrow('different issue');
  });


  it('renders task CLI formats and rejects cross-command selectors', () => {
    const args = ['--config', fixtureFile.path, '--project', 'example', '--issue', '8', '--format', 'json', 'task-status'];
    const writer = vi.fn<(value: string) => void>();
    runCli(args, writer);
    expect(JSON.parse(writer.mock.calls[0][0])).not.toHaveProperty('children');
    runCli([...args, '--format', 'markdown'], writer);
    expect(writer.mock.calls[1][0]).toContain('next:');
    expect(() => runCli([...args, '--pr', '16'], writer)).toThrow('requires');
    expect(() => runCli(args.filter(v => v !== '--issue' && v !== '8'), writer)).toThrow('requires');
    const mixed = [...args.slice(0, -1), '--contract', 'removed', 'pr-status'];
    expect(() => runCli(mixed, writer)).toThrow('Unknown option');
    expect(writer).toHaveBeenCalledTimes(2);
  });



it('renders the reviewer regression: valid 3565-character managed result without a text-size failure', () => {
  const state = githubFixtures.canonicalState();
  const reason = 'Valid detailed result. '.repeat(155);
  expect(reason).toHaveLength(3565);
  state.progress = { sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, at: now,
    reason, next: 'Independent review', trigger: 'Reviewer reply', evidence: [root], slices: [] };
  observations.currentBody = replaceBodyState(githubFixtures.canonicalText, state);
  const args = ['--config', fixtureFile.path, '--project', 'example', '--issue', '8', 'task-status'];
  const output: string[] = [];
  for (const format of [[], ['--format', 'brief'], ['--format', 'markdown'], ['--format', 'json']]) runCli([...args, ...format], value => output.push(value));
  for (const value of output.slice(0, 3)) {
    expect(value).toContain(`reason: ${reason.slice(0, 300)}… (full: --format json)`);
    expect(value.trim().split('\n').at(-1)).toBe('next: Reconcile the live PR and publish task-impl for its current head');
  }
  expect(JSON.parse(output[3]).reason).toBe(reason.trim());
  expect(JSON.parse(output[3]).reported.requirementsCurrent).toBe(true);
  expect(execFileSync).not.toHaveBeenCalledWith(expect.anything(), expect.arrayContaining(['PATCH']), expect.anything());
});


it('keeps native dependencies known when task body text is absent', () => {
  observations.currentBody = null; observations.records = [];
  expect(projection.projectTaskStatus(settings(), 8).dependencies).toEqual({ complete: true, items: [] });
});


it('projects English and Russian dependency states in status JSON, text and markdown', () => {
  for (const label of ['Depends on', 'Зависит от']) {
    const config = { ...settings(), taskSections: header('', label).split('\n').filter(line => line.startsWith('## ')).map(line => line.slice(3)) };
    const f = githubFixtures.githubFixture();
    f.issues.get(8)!.body = header('#11, #12', label);
    f.issues.get(11)!.state = 'closed';
    f.native.issues.get(8)!.blockedBy.nodes = [f.native.issues.get(11)!, f.native.issues.get(12)!];
    const status = projection.projectTaskStatus(config, 8);
    expect(status.dependencies.items.map(item => item.state)).toEqual(['closed', 'open']);
    expect(status.advisory.admission.state).toBe('no');
    expect(taskOutput.renderTask(status, { project: 'example', config: 'config/i247.yaml' })).toContain('depends: #11 ✅ closed · #12 ❌ open');
    expect(projection.taskStatusMarkdown(status)).toContain('#11 ✅ closed');
    f.issues.get(12)!.state = 'closed';
    expect(projection.projectTaskStatus(config, 8).advisory.admission).toMatchObject({ state: 'yes', reason: 'native_dependencies_closed' });
    f.issues.get(8)!.body = header('—');
    expect(projection.projectTaskStatus(config, 8).dependencies.items).toHaveLength(2);
    f.native.issues.get(8)!.blockedBy.nodes = [];
    expect(taskOutput.renderTask(projection.projectTaskStatus(config, 8), { project: 'example', config: 'x' })).toContain('depends: —');
    expect(projection.taskStatusMarkdown(projection.projectTaskStatus(config, 8))).toContain('**Depends:** —');
  }
});



it('projects command starts and completion in task-status JSON, text and markdown', () => {
  const f = githubFixtures.githubFixture();
  const state = githubFixtures.canonicalState();
  const receipt = commandReceipt({ role: 'implementer', sessionId: state.assignment!.sessionId },
    { verb: 'task-impl', issue: 8, pr: 17, head: 'a'.repeat(40), alias: 'implementer-8', recovery: 'Repeat original task-impl' }, { requestId: 'original' }, '2026-11-11T14:12:00.000Z');
  state.requests.push(receipt, { id: 'legacy', digest: 'a'.repeat(64), publication: null });
  f.setState(state);
  const project = f.config.projects.example.githubReadiness!;
  const running = projection.projectTaskStatus(project, 8);
  expect(running.commands).toEqual([expect.objectContaining({ requestId: receipt.id, summary: 'in flight: implementer-8 task-impl since 14:12', finishedAt: null, exit: null })]);
  expect(taskOutput.renderTask(running, { project: 'example', config: 'config/i247.yaml' })).toContain('in flight: implementer-8 task-impl since 14:12');
  expect(projection.taskStatusMarkdown(running)).toContain('in flight: implementer-8 task-impl since 14:12');
  finishCommand(receipt, '2026-11-11T14:13:02.000Z', 2);
  f.setState(state);
  const finished = projection.projectTaskStatus(project, 8);
  expect(finished.commands[0]).toMatchObject({ startedAt: receipt.command!.startedAt, finishedAt: '2026-11-11T14:13:02.000Z', exit: 2 });
  expect(taskOutput.renderTask(finished, { project: 'example', config: 'config/i247.yaml' })).toContain('finished: implementer-8 task-impl since 14:12; end 2026-11-11T14:13:02.000Z; exit 2');
  expect(projection.taskStatusMarkdown(finished)).not.toContain('in flight:');
});

it('projects ownership with the persisted old repository URL after cutover', () => {
  const state = githubFixtures.canonicalState();
  state.issue = state.issue.replace('/i247/', '/project-24-7/');
  observations.currentBody = replaceBodyState(githubFixtures.canonicalText, state);
  expect(status().owner).toBe(state.assignment!.owner);
});
