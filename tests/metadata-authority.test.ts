import { expect, it } from 'vitest';
import { requireMigrationBodyWritable } from '../src/metadata-authority.js';
import { commandReceipt } from '../src/command-receipt.js';
import * as bodyState from '../src/github-body.js';
import { canonicalState, canonicalText, bodyTime, pendingPublicationState } from './github-fixture.js';
import { actors, candidateSha } from './fixture.js';

it('respects pending publications and unfinished canonical commands, including the same coordinator session', () => {
  const pending = pendingPublicationState('pending', candidateSha);
  expect(() => requireMigrationBodyWritable(bodyState.replaceBodyState(canonicalText, pending), pending.issue)).toThrow('Publication pending');
  const state = canonicalState();
  state.requests.push(commandReceipt(actors.coordinator, { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'retry the original edit' }, {}, bodyTime));
  expect(() => requireMigrationBodyWritable(bodyState.replaceBodyState(canonicalText, state), state.issue)).toThrow('Migration blocked by unfinished command');
  state.requests[0].publication = { pr: 17, sha: candidateSha, workCycle: 1, status: 'superseded', error: null };
  expect(requireMigrationBodyWritable(bodyState.replaceBodyState(canonicalText, state), state.issue)).toBeUndefined();
  expect(requireMigrationBodyWritable('Ordinary issue text.', state.issue)).toBeUndefined();
});
