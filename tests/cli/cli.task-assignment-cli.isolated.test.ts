import { z } from 'zod';
import { assign, configured, data, review, verbState, run } from '../fixtures/task-verb-fixture.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as githubProcess from '../../src/github/github-process.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { bindTaskCheckout } from '../../src/task/task-checkout.js';
import { runCli } from '../../src/cli/cli.js';
import { literalText } from '../fixtures/literal-text.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

{
  it('returns JSON only after the current-head review permits acceptor assignment', async () => {
    configured();
    const directory = temporaryDirectory('ordered-assignment-');
    const config = path.join(directory.path, 'config.json');
    fs.writeFileSync(config, JSON.stringify(verbState.f.config));
    const argv = ['--config', config, '--role', 'coordinator', '--session', data.actors.coordinator.sessionId,
      '--issue', '8', '--target-role', 'acceptor', '--target-session', 'acceptor', '--format', 'json', 'task-assign'];
    const output: string[] = [];
    let refusal: unknown;
    try { await runCli(argv, value => output.push(value)); } catch (error) { refusal = error; }
    expect(refusal).toBeInstanceOf(VerbRefusal);
    expect((refusal as Error).message).toMatch(/^Earlier decision review must be published and passed for [a-f0-9]{40}$/);
    expect(output).toEqual([]);
    assign(); review();
    await runCli(argv, value => output.push(value));
    expect(JSON.parse(output[0])).toMatchObject({ command: 'task-assign', alias: 'acceptor-8' });
    directory.remove();
  });

  it('publishes literal flag summaries and file notes through the owning CLI', async () => {
    const temp = temporaryDirectory('literal-verbs-');
    try {
      const config = path.join(temp.path, 'config.json');
      const notes = path.join(temp.path, 'notes.md');
      fs.writeFileSync(config, JSON.stringify(verbState.f.config));
      const checked = `## Checked\n${literalText}`;
      fs.writeFileSync(notes, checked);
      const argv = ['--config', config, '--issue', '8', '--pr', '17', '--checkout', '/worker/selected'];
      vi.stubEnv('SUMMARY', literalText);
      await runCli([...argv, '--role', 'implementer', '--session', data.actors.implementer.sessionId, '--summary', literalText, 'task-impl'], () => {});
      expect(verbState.f.pull.body).toContain(literalText);
      expect(verbState.f.state().progress!.reason).toBe('Published result on the pull request');
      assign();
      await runCli([...argv, '--role', 'reviewer', '--session', data.actors.reviewer.sessionId, '--verdict', 'approve', '--notes', notes, 'review'], () => {});
      expect(verbState.comments.at(-1)!.body).toContain(checked);
      expect(vi.mocked(bindTaskCheckout).mock.lastCall?.slice(-2)).toEqual(['/worker/selected', data.candidateSha]);
      assign('acceptor', data.actors.acceptor.sessionId);
      await runCli([...argv, '--role', 'acceptor', '--session', data.actors.acceptor.sessionId, '--verdict', 'accept', '--notes', notes, 'decide'], () => {});
      expect(verbState.comments.at(-1)!.body).toContain(checked);
      expect(vi.mocked(bindTaskCheckout).mock.lastCall?.slice(-2)).toEqual(['/worker/selected', data.candidateSha]);
    } finally { vi.unstubAllEnvs(); temp.remove(); }
  });
}

{
  it('returns the existing primary and decision assignments without any write or reserve admission', () => {
    const snapshot = verbState.f.state();
    snapshot.assignment!.scope = verbState.f.config.githubReadiness!.taskDefaults!.outcomes.map(row => row.id);
    verbState.f.setState(snapshot);
    const primary = snapshot.assignment!;
    const repeat = () => assign(primary.role, primary.sessionId);
    expect(repeat()).toMatchObject({ result: { status: 'already assigned', changed: false, assignment: primary } });
    const initial = assign();
    const before = verbState.f.issues.get(8)!.body;
    const writes = verbState.f.calls.filter(c => c.patch).length;
    vi.mocked(githubProcess.githubCore).mockReturnValue({ remaining: 0, limit: 5000, resets_at: '2026-11-11T14:33:00Z' });
    const callCount = vi.mocked(execFileSync).mock.calls.length;
    const repeated = assign();
    expect(repeated).toMatchObject({ requestId: initial.requestId, alias: initial.alias, result: { status: 'already assigned', changed: false } });
    expect(repeated.next).toContain('already assigned');
    expect(repeat().requestId).toBe(primary.id);
    expect(vi.mocked(execFileSync).mock.calls.slice(callCount).every(call => !call[1]?.includes('--method') || call[1]?.includes('GET'))).toBe(true);
    expect(verbState.f.calls.filter(c => c.patch)).toHaveLength(writes);
    expect(verbState.f.issues.get(8)!.body).toBe(before);
  });

  it('refuses conflicting sessions and scopes, and never revives released or older-cycle assignments', () => {
    const initial = assign();
    expect(() => assign('reviewer', 'foreign')).toThrow(VerbRefusal);
    const state = verbState.f.state();
    state.decisionAssignments[0].scope = ['SCOPE'];
    verbState.f.setState(state);
    expect(() => assign()).toThrow('Decision scope already assigned');
    run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
    const replacement = assign();
    expect(replacement.requestId).not.toBe(initial.requestId);
    const nextCycle = verbState.f.state();
    nextCycle.assignment!.workCycle++;
    nextCycle.decisionAssignments[1].active = false;
    verbState.f.setState(nextCycle);
    expect(assign().alias).toBe('reviewer-8-c2');
  });

  it('rechecks earlier decisions on identical later-purpose assignment', () => {
    configured(); assign(); review();
    const first = assign('acceptor');
    expect(assign('acceptor')).toMatchObject({ requestId: first.requestId, result: { status: 'already assigned' } });
    verbState.f.pull.head.sha = data.previousSha;
    expect(() => assign('acceptor')).toThrow('Earlier decision review');
  });

  it('lets unfinished assignment receipts use their normal explicit retry path', () => {
    const assigned = assign();
    const state = verbState.f.state();
    const receipt = state.requests.find(r => r.id === assigned.requestId)!;
    receipt.command!.finishedAt = null;
    receipt.command!.exit = null;
    verbState.f.setState(state);
    expect(assign().requestId).toBe(assigned.requestId);
    expect(verbState.f.state().requests.find(r => r.id === assigned.requestId)!.command!.exit).toBe(0);
  });

  it.each(['text', 'json'])('reports identical assignments through the %s CLI without writes', async format => {
    const initial = assign();
    const directory = temporaryDirectory('assign-retry-cli-');
    try {
      const config = path.join(directory.path, 'config.json');
      fs.writeFileSync(config, JSON.stringify(verbState.f.config));
      const output: string[] = [];
      const before = verbState.f.issues.get(8)!.body;
      await runCli(['--config', config, '--role', 'coordinator', '--session', data.actors.coordinator.sessionId,
        '--issue', '8', '--target-role', 'reviewer', '--target-session', 'reviewer', '--format', format, 'task-assign'], value => output.push(value));
      if (format === 'json') expect(JSON.parse(output[0])).toMatchObject({ requestId: initial.requestId, result: { status: 'already assigned', changed: false } });
      else expect(output[0]).toContain('already assigned');
      expect(verbState.f.issues.get(8)!.body).toBe(before);
    } finally { directory.remove(); }
  });

  it('keeps pending publications blocking identical assignment retries', () => {
    assign();
    run('task-impl', { pr: 17, summary: 'Result awaiting publication' });
    const state = verbState.f.state();
    state.requests.findLast(r => r.publication)!.publication!.status = 'pending';
    verbState.f.setState(state);
    expect(() => assign()).toThrow('Publication pending');
  });

  it('refuses changed scope cardinality before replaying an old assignment receipt', () => {
    assign();
    const state = verbState.f.state();
    state.decisionAssignments[0].scope.push('SCOPE');
    verbState.f.setState(state);
    expect(() => assign()).toThrow(VerbRefusal);
  });

  it('preserves configured label recovery and closed-issue reconciliation on primary retries', () => {
    verbState.f.config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'working', color: 'ededed' } };
    run('task-release', { targetRole: 'implementer' }, data.actors.coordinator);
    const first = assign('implementer', data.actors.implementer.sessionId);
    expect(assign('implementer', data.actors.implementer.sessionId)).toMatchObject({ requestId: first.requestId, result: { status: 'already assigned' } });
    verbState.f.issues.get(8)!.state = 'closed';
    assign('implementer', data.actors.implementer.sessionId);
    expect(verbState.f.issues.get(8)!.labels.some(label => label.name === 'working')).toBe(false);
  });
}

const previewAlias = z.object({ alias: z.string() });

it('previews assignment aliases without writes across cycles and replacements', () => {
  const directory = temporaryDirectory('alias-preview-');
  const file = path.join(directory.path, 'config.json');
  fs.writeFileSync(file, JSON.stringify(verbState.f.config));
  const preview = (role: string, json = false) => {
    const output: string[] = [];
    const writes = verbState.f.calls.filter(call => call.patch).length;
    runSynchronousCli(['task-status', '--config', file, '--issue', '8', '--next-alias', role, '--format', json ? 'json' : 'text'], value => output.push(value));
    expect(verbState.f.calls.filter(call => call.patch)).toHaveLength(writes);
    return json ? previewAlias.parse(JSON.parse(output[0])).alias : output[0].trim();
  };
  const checkAssignment = (role: string, expected: string, session = role) => {
    const alias = preview(role, true);
    expect(alias).toBe(expected);
    expect(assign(role, session).alias).toBe(alias);
  };
  expect(() => preview('unknown')).toThrow('Unknown assignment role');
  expect(preview('reviewer')).toBe('reviewer-8');
  checkAssignment('reviewer', 'reviewer-8');
  run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
  checkAssignment('reviewer', 'reviewer-8-2', 'replacement');
  run('task-release', { targetRole: 'implementer' }, data.actors.coordinator);
  expect(() => preview('acceptor')).toThrow('Active primary assignment');
  checkAssignment('implementer', 'implementer-8-c2', 'replacement-builder');
  checkAssignment('reviewer', 'reviewer-8-c2');
  run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
  checkAssignment('reviewer', 'reviewer-8-c2-2', 'cycle-two-replacement');
  directory.remove();
});
