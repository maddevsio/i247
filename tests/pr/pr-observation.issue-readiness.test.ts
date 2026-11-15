import { assign, configured, data, decide, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import { requirements } from '../../src/github/github-requirements.js';
import { unmanagedIssueText } from '../../src/cli/markdown-source.js';

it('publishes issue readiness through results, decisions, delivery and later proof without changing requirements', () => {
  configured(false).delivery.freshness = 'merge-result';
  verbState.f.ciSpy.mockImplementation(() => ({ ...data.nativeCiEvidence(), identity: 'merge-result',
    candidate_sha: data.candidateSha, base_sha: data.candidateSha, tested_sha: data.previousSha, pr: '17' }));
  const text = '## Problem / goal\n\nFix publication.\n\n## In scope\n\nReadiness.\n\n## Out of scope\n\nGates.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — Implementation\n- [ ] **AC-02** — Decisions\n- [ ] **AC-03** — Live proof | after landing\n';
  const state = verbState.f.state();
  state.requirements = requirements(text);
  // Legacy repository identity remains readable, but generated links use configuration.
  state.issue = state.issue.replace('/i247/', '/project-24-7/');
  verbState.f.setState(state, text);
  const proof = `https://github.com/maddevsio/i247/commit/${data.candidateSha}`;
  const evidence = [
    { id: 'AC-01', status: 'verified', evidence: [proof], remaining: '' },
    { id: 'AC-02', status: 'in-progress', evidence: [proof], remaining: '[gates] CI, review, acceptance' },
    { id: 'AC-03', status: 'in-progress', evidence: [], remaining: 'Implementer: live proof after landing' },
  ];
  run('task-impl', { pr: 17, summary: 'Published', acEvidence: evidence });
  const issue = () => verbState.f.issues.get(8)!.body;
  const visible = () => unmanagedIssueText(issue());
  expect(issue()).toContain('| **AC-01** — Implementation | 🟢 Verified');
  expect(visible()).toContain('- [ ] **AC-01** — Implementation');
  expect(requirements(issue())).toEqual(requirements(text));
  expect(verbState.f.pull.body).toContain('## Evidence');
  expect(verbState.f.pull.body).toContain(`- AC-01: [${data.candidateSha.slice(0, 7)}](${proof})`);
  expect(verbState.f.pull.body).not.toMatch(/## Readiness|Criterion \| Status|AC-03/);
  assign(); review();
  expect(issue()).toContain('| **AC-02** — Decisions | 🟡 In progress');
  assign('acceptor'); decide();
  expect(issue()).toContain('| **AC-02** — Decisions | 🟢 Verified');
  expect(verbState.f.pull.body).not.toContain('maddevsio/project-24-7');
  expect(verbState.f.pull.body).toContain('[#8](https://github.com/maddevsio/i247/issues/8)');
  verbState.f.pull.draft = false;
  run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(issue()).toContain('| **AC-02** — Decisions | 🟢 Verified');
  expect(issue()).toContain('| **AC-03** — Live proof &#124; after landing | 🟡 In progress');
  evidence[2] = { id: 'AC-03', status: 'verified', evidence: [proof], remaining: '' };
  run('task-impl', { pr: 17, summary: 'Live proof recorded', acEvidence: evidence });
  expect(issue()).toContain('| **AC-03** — Live proof &#124; after landing | 🟢 Verified');
  expect(requirements(issue())).toEqual(requirements(text));
});
