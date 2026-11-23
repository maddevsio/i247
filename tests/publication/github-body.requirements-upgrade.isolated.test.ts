import * as fixture from '../fixtures/github-update-fixture.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { currentDecision, currentResult, readBodyState } from '../../src/publication/github-body.js';
import { requirements, upgradeRequirements } from '../../src/publication/github-requirements.js';
import { checkpointRequest } from '../fixtures/github-fixture.js';

const text = readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8').split('## Problem / goal')[1];
const body = `## Problem / goal${text}`.trim();

function oldEvidence(changed = false) {
  fixture.update(fixture.result());
  fixture.assign();
  fixture.decide(fixture.decision());
  const state = fixture.updateState.f.state();
  const old = `Historical header\n\n${body}\n\n## Operations\nOld tool text`;
  const previous = state.requirements.hash;
  state.requirements = { algorithm: 'sha256', snapshot: old, hash: createHash('sha256').update(old).digest('hex') };
  state.progress!.requirementsHash = state.requirements.hash;
  state.decisions[0].requirementsHash = state.requirements.hash;
  state.decisions.push({ ...state.decisions[0], id: 'stale-decision', requirementsHash: previous });
  fixture.updateState.f.setState(state, `New header\n${changed ? body.replace('Describe the problem', 'Changed problem') : body}\n\n## Operations\nNew tool text`);
  return state;
}

it('upgrades old-rule hashes on read and persists equivalent evidence on the next owned write', () => {
  const old = oldEvidence();
  const stored = fixture.updateState.f.issues.get(8)!.body;
  const state = fixture.updateState.f.state();
  expect(fixture.updateState.f.issues.get(8)!.body).toBe(stored);
  expect(state.version).toBe(old.version);
  expect(state.requirements).toEqual(requirements(body));
  expect(currentResult(state, 'SCOPE', fixture.candidateSha)?.verdict).toBe('passed');
  expect(currentDecision(state, 'acceptance', 'SCOPE', fixture.candidateSha, ['acceptor'])?.id).toBe('decision');
  expect(state.decisions[1].requirementsHash).toBe(old.decisions[1].requirementsHash);
  fixture.update(checkpointRequest(state, 'persist-upgrade'));
  const raw = fixture.updateState.f.issues.get(8)!.body;
  expect(JSON.parse(raw.match(/```json\n([\s\S]*?)\n```/)![1]) as unknown).toHaveProperty('requirements', requirements(body));
  expect(fixture.updateState.f.state().decisions).toEqual(state.decisions);
  expect(fixture.updateState.f.state().requirementsHistory).toEqual([]);
});

it('refuses changed requirements and leaves old evidence invalid after owner reconciliation', () => {
  const old = oldEvidence(true);
  expect(fixture.updateState.f.state().requirements).toEqual(old.requirements);
  expect(() => fixture.update(checkpointRequest(old, 'changed-checkpoint'))).toThrow('requirements changed');
  fixture.update(fixture.base('acknowledge-change', 'reconcile'));
  const state = fixture.updateState.f.state();
  expect(currentResult(state, 'SCOPE', fixture.candidateSha)).toBeNull();
  expect(currentDecision(state, 'acceptance', 'SCOPE', fixture.candidateSha, ['acceptor'])).toBeNull();
  expect(state.requirementsHistory[0].requirements).toEqual(old.requirements);
});

it('does not rewrite metadata from a future schema', () => {
  const state = oldEvidence(); state.schemaVersion = 2;
  const raw = fixture.updateState.f.issues.get(8)!.body.replace('"schemaVersion": 1', '"schemaVersion": 2');
  expect(readBodyState(raw, state.issue)!.requirements).toEqual(state.requirements);
});

it('upgrades without progress, keeps unmatched progress stale and rejects a corrupt stored snapshot', () => {
  const old = oldEvidence();
  const stale = structuredClone(old);
  old.progress = null;
  upgradeRequirements(old, body);
  expect(old.requirements).toEqual(requirements(body));
  stale.progress!.requirementsHash = '0'.repeat(64);
  upgradeRequirements(stale, body);
  expect(stale.progress!.requirementsHash).toBe('0'.repeat(64));
  const raw = fixture.updateState.f.issues.get(8)!.body;
  expect(() => readBodyState(raw.replace('Historical header', 'Corrupt header'), stale.issue)).toThrow('Invalid requirements snapshot hash');
});
