import { assign, configured, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import * as ownerGithubUpdate from '../../src/github/github-update.js';
import * as ownerVerbRefusal from '../../src/cli/verb-refusal.js';


it.each([['review', 'x'], ['decide', 'x'], ['review', '"'], ['decide', '"'], ['review', 'я'], ['decide', 'я']])('supports 16000-character %s notes (%s) and refuses larger notes before side effects', (command, character) => {
  configured(); assign();
  const notes = character.repeat(16000);
  const fields = { pr: 17, verdict: 'approve', notes };
  const result = run(command, fields, data.actors.reviewer);
  expect(verbState.f.state().decisions.at(-1)!.reason).toBe(notes.slice(0, 500));
  expect(verbState.f.state().decisions.at(-1)!.evidence).toContain(verbState.comments.at(-1)!.html_url);
  expect(verbState.comments.at(-1)!.body).toContain(notes);
  expect(JSON.parse(verbState.f.state().requests.find(r => r.id === result.requestId)!.operation!).reason).toHaveLength(500);
  expect(JSON.stringify(verbState.f.state())).not.toContain(notes);
  expect(Buffer.byteLength(verbState.f.issues.get(8)!.body, 'utf8')).toBeLessThan(65536);
  expect(run(command, fields, data.actors.reviewer).requestId).toBe(result.requestId);
  expect(verbState.comments).toHaveLength(1);
  for (const notes of ['x'.repeat(16001), ' '.repeat(16002)]) expect(() => run(command, { ...fields, notes }, data.actors.reviewer)).toThrow(`NOTES limit is 16000 characters; actual length ${notes.length}`);
  expect(() => run(command, { ...fields, notes: ' \n' }, data.actors.reviewer)).toThrow('NOTES must contain');
  expect(verbState.f.state().decisions).toHaveLength(1);
});


it('recovers comment evidence publication after a persisted write throws without duplicating full notes', () => {
  configured(); assign();
  const notes = '"'.repeat(16000);
  verbState.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8') && verbState.f.state().requests.some(r => r.id.startsWith('comment-'))) throw new Error('Evidence write uncertain');
  });
  expect(() => run('review', { pr: 17, verdict: 'approve', notes }, data.actors.reviewer)).toThrow('Canonical write failed or uncertain');
  expect(verbState.comments).toHaveLength(1);
  verbState.f.afterWrite();
  run('review', { pr: 17, verdict: 'approve', notes }, data.actors.reviewer);
  expect(verbState.comments).toHaveLength(1);
  expect(verbState.f.state().decisions[0].evidence).toEqual([verbState.f.pull.html_url, verbState.comments[0].html_url]);
  expect(verbState.f.state().requests.every(r => !r.operation!.includes(notes))).toBe(true);
});


it('refuses metadata overflow before a decision or comment is saved and names the byte cap', () => {
  configured(); assign();
  const state = verbState.f.state();
  state.legacy.references = ['https://example.com/' + 'x'.repeat(64000 - Buffer.byteLength(JSON.stringify(state, null, 2), 'utf8'))];
  verbState.f.issues.get(8)!.body = verbState.f.issues.get(8)!.body.replace(/```json\n[\s\S]*?\n```/, () => '```json\n' + JSON.stringify(state, null, 2) + '\n```');
  const patches = verbState.f.calls.filter(c => c.patch).length;
  try {
    run('review', { pr: 17, verdict: 'approve', notes: '"'.repeat(16000) }, data.actors.reviewer);
    expect.fail('Metadata overflow must be refused');
  } catch (error) {
    expect(error).toBeInstanceOf(ownerVerbRefusal.VerbRefusal);
    expect((error as Error).message).toContain('65536-byte cap');
  }
  expect(verbState.f.calls.filter(c => c.patch)).toHaveLength(patches);
  expect(verbState.f.state().decisions).toHaveLength(0);
  expect(verbState.comments).toHaveLength(0);
});


it('requires the same actor and a current independent decision before linking comment evidence', () => {
  configured(); assign(); const result = review();
  const baseline = verbState.f.state();
  const link = (actor = data.actors.reviewer) => ownerGithubUpdate.recordGithubDecision(verbState.f.config, actor, { projectId: 'example', issue: 8, requestId: 'evidence-check', expectedVersion: verbState.f.state().version, action: 'link-comment', decisionId: result.requestId, reference: verbState.comments[0].html_url });
  expect(() => link(data.actors.acceptor)).toThrow('Own decision');
  const mutations = [
    (state: typeof baseline) => { state.decisionAssignments = []; },
    (state: typeof baseline) => { state.decisionAssignments[0].workCycle++; },
    (state: typeof baseline) => { state.assignment = null; },
    (state: typeof baseline) => { state.decisions[0].requirementsHash = 'b'.repeat(64); },
    () => { verbState.f.pull.head.sha = data.previousSha; },
    (state: typeof baseline) => { state.decisions[0].revokedAt = state.updatedAt; },
  ];
  for (const change of mutations) {
    const state = structuredClone(baseline); verbState.f.pull.head.sha = data.candidateSha; change(state); verbState.f.setState(state);
    expect(() => link()).toThrow('Current owned decision');
  }
  verbState.f.pull.head.sha = data.candidateSha; verbState.f.setState(baseline);
  delete verbState.f.config.projects.example.githubReadiness!.decisions!.review;
  expect(() => link()).toThrow('Current owned decision');
});
