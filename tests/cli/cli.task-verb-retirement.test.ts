import { assign, configured, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import * as ownerCli from '../../src/cli/cli.js';
import * as ownerGithubUpdate from '../../src/task/github-update.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prCheck, prStatus } from '../../src/pr/pr-status.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';


it('assigns replacement ordinals within a cycle, keeps retries stable and projects distinct thread identities', () => {
  const first = assign();
  expect(first.alias).toBe('reviewer-8');
  run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
  const replacement = assign('reviewer', 'replacement-thread');
  expect(replacement.alias).toBe('reviewer-8-2');
  expect(assign('reviewer', 'replacement-thread').alias).toBe('reviewer-8-2');
  expect(verbState.f.state().decisionAssignments.map(a => a.owner)).toEqual(['reviewer-8', 'reviewer-8-2']);

});


it.each(['moved', 'closed', 'merged'])('retires a pending comment when its PR is %s without losing the decision', disposition => {
  configured(); assign();
  verbState.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8') && verbState.f.state().requests.some(r => r.id.startsWith('comment-'))) throw new Error('Evidence write uncertain');
  });
  expect(() => review()).toThrow('Canonical write failed or uncertain');
  verbState.f.afterWrite();
  const recorded = verbState.f.state().decisions[0];
  const pending = verbState.f.state().requests.find(r => r.id.startsWith('comment-'))!;
  expect(pending.publication!.status).toBe('pending');
  expect(() => assign('business')).toThrow(`wait for reviewer-8 review ${recorded.id} to finish`);
  if (disposition === 'moved') verbState.f.pull.head.sha = data.previousSha;
  if (disposition === 'closed') verbState.f.pull.state = 'closed';
  if (disposition === 'merged') verbState.f.pull.merged = true;
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  const task = ownerTaskStatus.projectTaskStatus(settings, 8);
  expect(task.publication).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: pending.id, status: 'superseded' })]));
  expect(prStatus(settings, observePr(settings, 17)).publication).toContain('superseded');
  expect(() => ownerGithubUpdate.recordGithubDecision(verbState.f.config, data.actors.reviewer, { projectId: 'example', issue: 8, requestId: pending.id, action: 'retry' })).toThrow(ownerVerbRefusal.VerbRefusal);
  expect(() => review()).toThrow(ownerVerbRefusal.VerbRefusal);
  expect(verbState.f.state().decisions[0]).toEqual(recorded);
  run('task-impl', { pr: 17, summary: 'Fresh result after supersession' });
  verbState.f.config.roles.replacement = { ...verbState.f.config.roles.reviewer };
  verbState.f.config.topology.actors = { ...verbState.f.config.topology.actors, replacement: { ...verbState.f.config.topology.actors.reviewer } };
  verbState.f.config.githubReadiness!.decisions!.review.roles.push('replacement');
  assign('replacement');
  run('task-release', { targetRole: 'replacement' }, data.actors.coordinator);
  expect(verbState.f.state().requests.find(r => r.id === pending.id)!.publication!.status).toBe('superseded');
  expect(verbState.f.state().decisions[0]).toEqual(recorded);
  const directory = temporaryDirectory('superseded-status-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(verbState.f.config));
  for (const command of ['task-status', 'pr-status']) {
    for (const format of ['json', 'text']) {
      const output: string[] = [];
      ownerCli.runCli(['--config', config, '--project', 'example', '--issue', '8', ...(command === 'pr-status' ? ['--pr', '17'] : []), '--format', format, command], value => output.push(value));
      expect(output.join('')).toContain('superseded');
    }
  }
  directory.remove();
  verbState.f.pull.head.sha = data.candidateSha; verbState.f.pull.state = 'open'; verbState.f.pull.merged = false;
  expect(() => ownerGithubUpdate.recordGithubDecision(verbState.f.config, data.actors.reviewer, { projectId: 'example', issue: 8, requestId: pending.id, action: 'retry' })).toThrow('Publication superseded');
  run('task-impl', { pr: 17, summary: 'Restored candidate verified again' });
  expect(() => review()).toThrow('Publication superseded');
});


it.each(['review', 'decide'])('retires a stale pending %s after a historical requirements edit and unblocks reconciliation', command => {
  const settings = configured(); assign();
  const retry = () => run(command, { pr: 17, verdict: 'approve', notes: 'Independent evidence' }, data.actors.reviewer);
  verbState.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8') && verbState.f.state().requests.some(r => r.id.startsWith('comment-'))) throw new Error('Evidence write uncertain');
  });
  expect(retry).toThrow(ownerVerbRefusal.VerbRefusal);
  verbState.f.afterWrite();
  const recorded = verbState.f.state().decisions[0];
  const pending = verbState.f.state().requests.filter(r => r.publication?.status === 'pending').map(r => r.id);
  expect(pending.length).toBeGreaterThan(0);
  // Current task-edit still refuses the in-flight writer. The historical #182 edit
  // is reproduced at the controlled GitHub body boundary, without bypassing admission.
  const directory = temporaryDirectory('stale-review-edit-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(verbState.f.config));
  const edit = () => ownerCli.runCli(['task-edit', '--config', config, '--project', 'example', '--role', 'coordinator', '--session', 'director', '--issue', '8', '--state', 'auto'], () => {});
  expect(edit).toThrow(/wait for|Publication pending/);
  directory.remove();
  verbState.f.issues.get(8)!.body += '\nRequirements narrowed by the historical task-edit.\n';
  expect(retry).toThrow(/Publication superseded;.*i247 task-reconcile/);
  expect(verbState.f.state().requests.filter(r => pending.includes(r.id)).every(r => r.publication?.status === 'superseded')).toBe(true);
  const contract = readinessForIssue(settings, 8);
  expect(prStatus(contract, observePr(contract, 17)).rows.find(r => r.id === 'REVIEW')!.verdict).not.toBe('passed');
  expect(run('task-reconcile')).toMatchObject({ result: { status: 'recorded' } });
  expect(ownerTaskStatus.projectTaskStatus(settings, 8).requirementsCurrent).toBe(true);
  expect(verbState.f.state().decisions[0]).toEqual(recorded);
  expect(retry).toThrow(ownerVerbRefusal.VerbRefusal);
});


it.each(['task-ready', 'deliver', 'pr-status-update'])('persists retirement before %s side effects so restored heads cannot resurrect receipts', command => {
  configured();
  const state = verbState.f.state();
  state.requests.push({ id: 'abandoned', digest: 'b'.repeat(64), publication: { pr: 17, sha: data.previousSha, workCycle: 1, status: 'pending', error: null } });
  verbState.f.setState(state);
  verbState.f.issues.get(8)!.body = data.header('—') + '\n' + verbState.f.issues.get(8)!.body;
  if (command === 'task-ready') run(command, {}, data.actors.coordinator);
  else if (command === 'deliver') {
    verbState.f.pull.draft = false;
    expect(() => run(command, { pr: 17 }, data.actors.coordinator)).toThrow('Delivery blocked');
  } else {
    const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
    prCheck(settings, 17);
  }
  expect(verbState.f.state().requests.find(r => r.id === 'abandoned')!.publication!.status).toBe('superseded');
  verbState.f.pull.head.sha = data.previousSha;
  expect(ownerTaskStatus.projectTaskStatus(readinessForIssue(verbState.f.config.githubReadiness!, 8), 8).publication).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: 'abandoned', status: 'superseded' })]));
});
