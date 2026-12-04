import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as scenario from '../fixtures/task-status-fixture.js';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { replaceBodyState } from '../fixtures/github-update/legacy-issue-body.js';
import { taskBrief } from '../../src/task/task-brief.js';
import { issueRequirements } from '../../src/task/task-observation.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import * as githubFixtures from '../fixtures/github-fixture.js';

it('projects no assignment or progress from historical comments even when their digest matches', () => {
  const changed = scenario.body + 'Changed requirements.\n';
  const reconciled = { ...scenario.relation, kind: 'requirements-reconcile', requestId: 'reconciled', requirements: { algorithm: 'sha256', hash: scenario.digest(changed), snapshot: changed } };
  scenario.observations.currentBody = changed;
  for (const hash of [undefined, scenario.requirements.hash, scenario.digest(changed)]) {
    scenario.observations.records = [scenario.comment(1, scenario.assignment), scenario.comment(2, { ...scenario.progress(), requirementsHash: hash }), scenario.comment(3, reconciled)];
    const projected = projectTaskStatus(scenario.settings(), 8);
    expect(projected).toMatchObject({ source: 'unmanaged', assignment: null, progress: null });
  }
});

  it('retains reported facts and retry guidance through a failed publication projection', () => {
    const state = githubFixtures.canonicalState();
    state.progress = { sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, at: scenario.now, reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply', evidence: [], slices: [] };
    state.requests = [{ id: 'result-request', digest: 'b'.repeat(64), publication: { pr: 17, sha: 'a'.repeat(40), workCycle: 1, status: 'pending', error: 'Publication uncertain' } }];
    scenario.setFacts(state, githubFixtures.canonicalText);
    const config = scenario.settings();
    const result = projectTaskStatus(config, 8);
    const brief = taskBrief(result, { project: 'example', config: 'i247.yaml' });
    expect(brief.reason).toContain('publication failed or uncertain');
    expect(brief.next).toContain('result-request');
    expect(brief.reported).toMatchObject({ reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply' });
  });

  it('retains attributed worker facts when requirements have changed', () => {
    const state = githubFixtures.canonicalState();
    state.progress = { sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, at: scenario.now,
      reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply', evidence: [], slices: [] };
    scenario.setFacts(state, githubFixtures.canonicalText + 'Changed requirements.\n');
    const brief = taskBrief(projectTaskStatus(scenario.settings(), 8), { project: 'example', config: 'i247.yaml' });
    expect(brief.reason).toContain('requirements hash');
    expect(brief.reported).toMatchObject({ reason: 'Blocked on security review', next: 'Request review', trigger: 'Review reply', requirementsCurrent: false });
  });

  it('keeps reconciled old reports stale and unknown provenance unknown through every status override', () => {
    const state = githubFixtures.canonicalState();
    const oldHash = state.requirements.hash;
    const newText = githubFixtures.canonicalText + 'Changed requirements.\n';
    state.requirements = { algorithm: 'sha256', hash: scenario.digest(newText), snapshot: newText };
    state.progress = { sha: 'a'.repeat(40), requirementsHash: oldHash, at: scenario.now, reason: 'Blocked on dependency', next: 'Ask owner', trigger: 'Owner reply', evidence: [], slices: [] };
    const config = scenario.settings();
    for (const closed of [false, true]) {
      scenario.observations.nativeState = closed ? 'closed' : 'open';
      for (const failed of [false, true]) {
        state.requests = failed ? [{ id: 'failed-result', digest: 'b'.repeat(64), publication: { pr: 17, sha: 'a'.repeat(40), workCycle: 1, status: 'pending', error: 'Uncertain' } }] : [];
        scenario.setFacts(state, newText);
        const result = projectTaskStatus(config, 8);
        const brief = taskBrief(result, { project: 'example', config: 'i247.yaml' });
        expect(brief.reported).toMatchObject({ reason: 'Blocked on dependency', next: 'Ask owner', trigger: 'Owner reply', requirementsHash: oldHash, requirementsCurrent: false });
        expect(result.progress).toBeNull();
        if (failed && !closed) expect(brief.next).toContain('failed-result');
        if (closed) expect(brief.state).toBe('closed');
      }
    }
    delete state.progress.requirementsHash;
    scenario.setFacts(state, newText);
    const unknown = projectTaskStatus(config, 8);
    expect(unknown.reported).toMatchObject({ requirementsHash: null, requirementsCurrent: null });
    expect(unknown.progress).toBeNull();
    state.progress.requirementsHash = state.requirements.hash;
    scenario.observations.nativeState = 'open'; state.requests = [];
    scenario.setFacts(state, newText);
    const fresh = projectTaskStatus(config, 8);
    expect(fresh.reported).toMatchObject({ requirementsHash: state.requirements.hash, requirementsCurrent: true });
    expect(fresh.progress?.revision).toBe('a'.repeat(40));
    state.progress = null;
    scenario.setFacts(state, newText);
    expect(projectTaskStatus(config, 8).reported).toBeNull();
  });

  it('preserves a reported blocker through the closed-issue projection and brief', () => {
    scenario.observations.nativeState = 'closed';
    const state = githubFixtures.canonicalState();
    state.progress = { sha: 'a'.repeat(40), requirementsHash: state.requirements.hash, at: scenario.now,
      reason: 'Blocked: waiting for security review', next: 'Request security review', trigger: 'Security review reply', evidence: [], slices: [] };
    scenario.setFacts(state, githubFixtures.canonicalText);
    const projected = projectTaskStatus(scenario.settings(), 8);
    const brief = taskBrief(projected, { project: 'example', config: 'i247.yaml' });
    expect(brief).toMatchObject({ state: 'closed', phase: 'Closed — native GitHub issue' });
    expect(brief.reason).toContain('Blocked: waiting for security review');
    expect(brief.next).toContain('Request security review');
    expect(brief.trigger).toContain('Security review reply');
  });

  it('accepts the actual shipped issue template as a canonical task description', () => {
    const template = readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8');
    expect(template.match(/^\| (?:Parent|Depends on|Blocks) \|/gm)).toBeNull();
    expect(template.match(/^## .+$/gm)).toEqual(['## Problem / goal', '## In scope', '## Out of scope', '## Acceptance criteria']);
    expect(template).toContain('- [ ] **AC-01**');
    const snapshot = issueRequirements(template);
    expect(snapshot).toContain('## Acceptance criteria');
    const state = githubFixtures.canonicalState();
    state.requirements = { algorithm: 'sha256', hash: scenario.digest(snapshot), snapshot };
    expect(issueRequirements(replaceBodyState(template, state))).toBe(snapshot);
    expect(scenario.digest(issueRequirements(replaceBodyState(template, state)))).toBe(state.requirements.hash);
    expect(() => issueRequirements('## Problem and bounded result\n\n## Acceptance\nOnly criteria')).toThrow('outcome requirements');
  });

  it('keeps a managed assignment without a binding unknown and renders an empty decision scope', () => {
    const state = githubFixtures.canonicalState();
    state.binding = null;
    scenario.setFacts(state, githubFixtures.canonicalText);
    const config = scenario.settings();
    config.taskDefaults!.outcomes = [];

    const result = projectTaskStatus(config, 8);
    expect(result).toMatchObject({ source: 'installation', owner: 'worker', thread: '❔ unknown — no binding receipt', requirementsCurrent: true });
    expect(result.decisions).toEqual([]);
  });

it('recognizes quick-check task requirements without changing historical assignment contracts', () => {
  scenario.observations.records = [];
  const template = readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8');
  scenario.observations.currentBody = template.slice(template.indexOf('## Problem / goal')).replace('make check', 'make quick');
  const result = projectTaskStatus(scenario.settings(), 8);
  expect(result.advisory.admission.reason).not.toBe('invalid_factory_task');
});

it('keeps task-status decisions unchanged after removing legacy field labels', () => {
  scenario.observations.labels = ['ready', 'priority:high', 'blocked'];
  const before = projectTaskStatus(scenario.settings(), 8, Date.parse(scenario.now));
  scenario.observations.labels = ['ready'];
  const after = projectTaskStatus(scenario.settings(), 8, Date.parse(scenario.now));
  expect(after).toEqual({ ...before, labels: ['ready'] });
});

it('projects one stalled observation with advice and total age while keeping disabled base status usable', () => {
  const state = githubFixtures.canonicalState();
  state.triage = { requestId: 'triaged', assignmentId: state.assignment!.id, at: '2026-11-10T21:00:00Z', action: 'keep', reason: 'Keep the remaining outcome', role: 'coordinator', sessionId: 'director', counts: { ownReturns: 0, externalReturns: 0, ageHours: 1 } };
  scenario.setFacts(state, githubFixtures.canonicalText);
  const rule = { level: 1, metric: 'ageHours' as const, at: 1, action: 'Identify the remaining outcome.' };
  const advice = { enabled: true, rules: [rule] };
  const config = scenario.settings();
  config.stalled = { afterHours: 1, ownReturns: 3, externalReturns: 3, advice };
  const observed = projectTaskStatus(config, 8, Date.parse('2026-11-10T22:00:00Z'));
  expect(observed).toHaveProperty('stalled');
  expect(observed.stalled).toMatchObject({ ageHours: 1, totalAgeHours: 2, ageBaseline: 'triage', advice: rule, reaction: { outcome: 'unknown' } });
  advice.enabled = false;
  const disabled = projectTaskStatus(config, 8, Date.parse('2026-11-10T22:00:00Z'));
  expect(disabled.stalled).toMatchObject({ advice: null, totalAgeHours: 2, line: asymmetric.stringContaining('stalled') });
  expect(disabled.owner).toBe(observed.owner);
  expect(disabled.advisory).toEqual(observed.advisory);
});
