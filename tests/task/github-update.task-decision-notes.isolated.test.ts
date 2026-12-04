import { assign, configured, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import * as ownerGithubUpdate from '../../src/task/github-update.js';


it.each([['review', 'x'], ['decide', 'x'], ['review', '"'], ['decide', '"'], ['review', 'я'], ['decide', 'я']])('supports 16000-character %s notes (%s) and refuses larger notes before side effects', (command, character) => {
  configured(); assign();
  const notes = character.repeat(16000);
  const fields = { pr: 17, verdict: 'approve', notes };
  const result = run(command, fields, data.actors.reviewer);
  expect(verbState.f.state().decisions.at(-1)!.reason).toBe('Decision evidence on the pull request');
  expect(verbState.f.state().decisions.at(-1)!.evidence).toContain(verbState.comments.at(-1)!.html_url);
  expect(verbState.comments.at(-1)!.body).toContain(notes);
  expect(verbState.f.state().requests.find(r => r.id === result.requestId)).not.toHaveProperty('operation');
  expect(JSON.stringify(verbState.f.state())).not.toContain(notes);
  expect(Buffer.byteLength(verbState.f.issues.get(8)!.body, 'utf8')).toBeLessThan(65536);
  expect(run(command, fields, data.actors.reviewer).requestId).toBe(result.requestId);
  expect(verbState.comments).toHaveLength(1);
  for (const notes of ['x'.repeat(16001), ' '.repeat(16002)]) expect(() => run(command, { ...fields, notes }, data.actors.reviewer)).toThrow(`NOTES limit is 16000 characters; actual length ${notes.length}`);
  expect(() => run(command, { ...fields, notes: ' \n' }, data.actors.reviewer)).toThrow('NOTES must contain');
  expect(verbState.f.state().decisions).toHaveLength(1);
});


it('recovers a lost PR comment response without duplicating full notes or announcing an unconfirmed review', () => {
  configured(); assign();
  const notes = '"'.repeat(16000);
  verbState.uncertain = 'comment';
  const submit = () => run('review', { pr: 17, verdict: 'approve', notes }, data.actors.reviewer);
  expect(submit).toThrow('Comment outcome uncertain');
  expect(verbState.comments).toHaveLength(1);
  expect(verbState.f.comments.get(8)?.some(comment => (comment as { body: string }).body.includes('approved'))).toBe(false);
  verbState.uncertain = '';
  submit();
  expect(verbState.comments).toHaveLength(1);
  expect(verbState.f.state().decisions[0].evidence).toEqual([verbState.f.pull.html_url, verbState.comments[0].html_url]);
  expect(JSON.stringify(verbState.f.state())).not.toContain(notes);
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
  delete verbState.f.config.githubReadiness!.decisions!.review;
  expect(() => link()).toThrow('Current owned decision');
});
