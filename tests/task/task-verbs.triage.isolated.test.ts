import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as roleFixture from '../fixtures/role-capability-fixture.js';
import { expect, it, vi } from 'vitest';
import { afterIssueFactsSaved, run, verbState, data } from '../fixtures/task-verb-fixture.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { renderTask } from '../../src/task/render-task-status.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { runCli } from '../../src/cli/cli.js';
import * as configFile from '../../src/config/config-file.js';

it('records triage through flags and JSON, preserves it on restart and retries without another reset', async () => {
  vi.spyOn(configFile, 'loadConfig').mockImplementation(() => verbState.f.config);
  const issue = verbState.f.issues.get(8)!;
  const description = issue.body;
  const output: string[] = [];
  const argv = ['task-triage', '--config', 'fixture', '--role', 'coordinator', '--session', 'director', '--issue', '8'];
  await runCli([...argv, '--action', 'keep', '--reason', 'Deliver this scope'], value => output.push(value));
  expect(output.join('')).toContain('Notify supervisor: #8:');
  const state = verbState.f.state();
  expect(state.triage).toMatchObject({ action: 'keep', reason: 'Deliver this scope', role: 'coordinator', sessionId: 'director' });
  const retried = run('task-triage', { action: 'keep', reason: 'Deliver this scope' }, data.actors.coordinator);
  expect(retried.requestId).toBe(state.triage!.requestId);
  expect(verbState.f.state().triage).toEqual(state.triage);
  expect(issue.body).toBe(description);
  expect(verbState.f.comments.get(8)).toBeUndefined();
  const legacy = verbState.f.state();
  delete legacy.requests.find(receipt => receipt.id === retried.requestId)!.command;
  verbState.f.setState(legacy);
  expect(() => run('task-triage', { action: 'keep', reason: 'Deliver this scope' }, data.actors.coordinator)).toThrow('No retry receipt for this operation and trusted actor');
  verbState.f.setState(state, issue.body);
  const json: string[] = [];
  const temp = temporaryDirectory('triage-input-');
  const input = join(temp.path, 'request.json');
  fs.writeFileSync(input, JSON.stringify({ config: 'fixture', issue: '8', action: 'split', reason: 'Narrow scope', format: 'json' }));
  await runCli(['task-triage', '--role', 'coordinator', '--session', 'director', '--input', input], value => json.push(value));
  temp.remove();
  expect(JSON.parse(json.join(''))).toMatchObject({ command: 'task-triage', next: asymmetric.stringContaining('split: Narrow scope') });
  const override = run('task-triage', { action: 'keep', reason: 'Deliver this scope' }, data.actors.coordinator);
  expect(override.requestId).not.toBe(retried.requestId);
  expect(verbState.f.state().triage!.action).toBe('keep');
});

it('allows the supervisor, refuses a specialist or missing assignment, and admits the next crossing', () => {
  const fields = { action: 'keep', reason: 'Still justified' };
  expect(() => run('task-triage', fields)).toThrow('Forbidden: task.triage');
  run('task-triage', fields, { role: 'supervisor', sessionId: 'supervisor' });
  const first = verbState.f.state().triage!;
  const state = verbState.f.state(); state.triage!.at = '2026-11-01T00:00:00.000Z'; verbState.f.setState(state);
  run('task-triage', fields, { role: 'supervisor', sessionId: 'supervisor' });
  expect(verbState.f.state().triage!.requestId).not.toBe(first.requestId);
  const unassigned = verbState.f.state(); unassigned.assignment = null; verbState.f.setState(unassigned);
  expect(() => run('task-triage', { ...fields, reason: 'Unassigned' }, data.actors.coordinator)).toThrow('Active implementer');
  coreStore(verbState.f.config).update((state, save) => {
    delete state!.issueFacts?.[verbState.f.issues.get(8)!.html_url];
    save(state!);
  });
  expect(() => run('task-triage', { ...fields, reason: 'No managed state' }, data.actors.coordinator)).toThrow('Active GitHub assignment ownership required');
});

it('recovers uncertain canonical writes after another age crossing with the same receipt and notification', () => {
  vi.useFakeTimers();
  try {
    const save = afterIssueFactsSaved(() => { throw new Error('Controlled interruption after state save'); });
    expect(() => run('task-triage', { action: 'restart', reason: 'Quality' }, data.actors.coordinator)).toThrow('Canonical write failed');
    save.mockRestore();
    const recorded = verbState.f.state().triage!;
    vi.setSystemTime(Date.now() + 7 * 3600000);
    const result = run('task-triage', { action: 'restart', reason: 'Quality' }, data.actors.coordinator);
    expect(result.requestId).toBe(recorded.requestId);
    expect(result.next).toContain(`${recorded.counts.ageHours.toFixed(1)}h; restart: Quality`);
  } finally { vi.useRealTimers(); }
});

it('projects exactly one status signal without adding transport reads and suppresses closed tasks', () => {
  const settings = { ...verbState.f.config.githubReadiness!, installation: verbState.f.config };
  const now = Date.parse(data.canonicalState().assignment!.at);
  const before = verbState.f.calls.length;
  const quiet = projectTaskStatus(settings, 8, now);
  const count = verbState.f.calls.length - before;
  const second = verbState.f.calls.length;
  const stalled = projectTaskStatus(settings, 8, now + 6 * 3600000);
  expect(verbState.f.calls.length - second).toBe(count);
  expect(renderTask(quiet, { project: 'example', config: 'fixture' })).not.toContain('⚠ stalled');
  expect(renderTask(stalled, { project: 'example', config: 'fixture' }).match(/⚠ stalled/g)).toHaveLength(1);
  verbState.f.issues.get(8)!.state = 'closed';
  expect(projectTaskStatus(settings, 8, now + 7 * 3600000).stalled).toBeNull();
});

it('records useful triage after two elapsed hours and renders unknown reaction without reducing total age', () => {
  const assignmentAt = verbState.f.state().assignment!.at;
  const assigned = Date.parse(assignmentAt);
  verbState.f.config.tasks.stall = { afterHours: 1, ownReturns: 3, externalReturns: 3 };
  const settings = { ...verbState.f.config.githubReadiness!, installation: verbState.f.config, stalled: verbState.f.config.tasks.stall };
  vi.useFakeTimers();
  try {
    vi.setSystemTime(assigned + 2 * 3600000);
    expect(projectTaskStatus(settings, 8).stalled).toMatchObject({ ageHours: 2, totalAgeHours: 2 });
    run('task-triage', { action: 'keep', reason: 'Finish the remaining user outcome with candidate proof' }, data.actors.coordinator);
    const state = verbState.f.state();
    expect(state.assignment!.at).toBe(assignmentAt);
    expect(state.triage).toMatchObject({ action: 'keep', counts: { ageHours: 2 } });
    const status = projectTaskStatus(settings, 8);
    expect(status.stalled).toMatchObject({ ageHours: 0, totalAgeHours: 2, ageBaseline: 'triage', reaction: { outcome: 'unknown', proof: null } });
    expect(renderTask(status, { project: 'example', config: 'fixture' })).toContain('stalled_reaction: Triage keep: Finish the remaining user outcome with candidate proof; next proof: unknown; outcome: unknown');
    vi.setSystemTime(assigned + 3 * 3600000);
    expect(projectTaskStatus(settings, 8).stalled).toMatchObject({ ageHours: 1, totalAgeHours: 3, line: asymmetric.stringContaining('total age 3.0h; baseline age 1.0h since triage') });
  } finally { vi.useRealTimers(); }
});

it('records triage through renamed authority and refuses revoked capability before writes', () => {
  roleFixture.renameRoles(verbState.f.config);
  const actor = { role: 'steward', sessionId: 'bound-steward' };
  const fields = { action: 'split', reason: 'Bound the scope' };
  run('task-triage', fields, actor);
  expect(verbState.f.state().triage!.role).toBe(actor.role);
  verbState.f.config.roles.steward.permissions = ['github.update'];
  const before = verbState.f.calls.length;
  expect(() => run('task-triage', fields, actor)).toThrow('Forbidden: task.triage');
  expect(verbState.f.calls).toHaveLength(before);
});
