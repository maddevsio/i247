import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import * as ownerGithubBody from '../../src/publication/github-body.js';
import * as ownerMarkdownSource from '../../src/cli/markdown-source.js';
import { candidateSha } from '../fixtures/fixture.js';
import { decided } from '../fixtures/github-body-fixture.js';
import { bodyTime, canonicalState, canonicalText, taskUrl } from '../fixtures/github-fixture.js';

it('preserves exact human requirements and prose through metadata updates and ignores quoted/fenced marker examples', () => {
  const state = canonicalState();
  const body = ownerGithubBody.replaceBodyState(canonicalText, state);
  expect(ownerMarkdownSource.requirementsText(body)).toBe(canonicalText);
  expect(ownerGithubBody.readBodyState(body, state.issue)).toEqual(state);
  state.version++;
  const next = ownerGithubBody.replaceBodyState(body, state);
  expect(next.endsWith(canonicalText)).toBe(true);
  expect(ownerGithubBody.readBodyState(next, state.issue)?.version).toBe(2);
  expect(ownerGithubBody.readBodyState(`Quoted ${ownerGithubBody.metadataStart}\n\`\`\`md\n${ownerGithubBody.metadataStart}\n${ownerGithubBody.metadataEnd}\n\`\`\`\n`, state.issue)).toBeNull();
  expect(() => ownerGithubBody.readBodyState(body, taskUrl(12))).toThrow('different issue');
  expect(() => ownerGithubBody.readBodyState(`${ownerGithubBody.metadataStart}\nno JSON\n${ownerGithubBody.metadataEnd}`, state.issue)).toThrow('Missing');
  expect(() => ownerGithubBody.readBodyState(`${ownerGithubBody.metadataStart}\n\`\`\`json\ninvalid\n\`\`\`\n${ownerGithubBody.metadataEnd}`, state.issue)).toThrow();
  expect(() => ownerGithubBody.readBodyState(`${ownerGithubBody.metadataEnd}\n${ownerGithubBody.metadataStart}`, state.issue)).toThrow('markers');
  expect(() => ownerGithubBody.readBodyState(`${ownerGithubBody.metadataStart}\n${'x'.repeat(65537)}\n${ownerGithubBody.metadataEnd}`, state.issue)).toThrow('65536');
  const large = 'x'.repeat(65537); state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(large).digest('hex'), snapshot: large };
  expect(() => ownerGithubBody.replaceBodyState(canonicalText, state)).toThrow('65536');
  expect(ownerGithubBody.bodyStateSchema.parse({ ...state, unexpected: true }).unexpected).toBe(true);
});


it('limits temporary creation bindings to unfinished receipts in the same repository', () => {
  const state = canonicalState();
  state.issue = taskUrl(0);
  const command = { verb: 'task-new', issue: 0, pr: null, head: null, alias: 'coordinator', role: 'coordinator', sessionId: 'creator', startedAt: bodyTime, finishedAt: null as string | null, exit: null, recovery: 'Inspect the original task-new request' };
  const receipt = { id: 'creation', digest: 'a'.repeat(64), publication: null, command };
  state.requests = [receipt];
  expect(ownerGithubBody.readBodyState(ownerGithubBody.replaceBodyState(canonicalText, state), taskUrl(90))).toEqual(state);
  expect(() => ownerGithubBody.readBodyState(ownerGithubBody.replaceBodyState(canonicalText, state), 'https://github.com/another/repository/issues/90')).toThrow('different issue');
  for (const mutate of [() => { state.requests = [{ id: 'legacy', digest: 'a'.repeat(64), publication: null }]; }, () => { command.verb = 'task-edit'; }, () => { command.issue = 90; }, () => { command.finishedAt = bodyTime; }]) {
    state.requests = [structuredClone(receipt)];
    state.requests[0].command = command;
    command.verb = 'task-new'; command.issue = 0; command.finishedAt = null;
    mutate();
    expect(() => ownerGithubBody.readBodyState(ownerGithubBody.replaceBodyState(canonicalText, state), taskUrl(90))).toThrow('different issue');
  }
});


it('round trips unknown metadata fields at every stored depth and refuses future-version rewrites', () => {
  const state = decided();
  state.requests[0].command = { verb: 'task-impl', issue: 8, alias: 'implementer-8', role: 'implementer', startedAt: bodyTime, finishedAt: bodyTime, exit: 0 };
  state.progress = { sha: candidateSha, reason: 'Progress', next: 'Review', trigger: 'Review event', evidence: [], slices: [{ issue: 20, phase: 'implementing', reason: 'Work', next: 'Check', trigger: 'Done' }], at: bodyTime,
    outcomes: [{ id: 'SCOPE', verdict: 'unknown', summary: 'Pending', evidence: [] }] };
  state.execution = { input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null, assignmentId: state.assignment!.id, workCycle: 1, startedAt: null, progressedAt: null, progress: null };
  state.assignmentHistory = [{ assignment: state.assignment!, binding: state.binding, progress: state.progress, execution: state.execution, disposition: 'completed', reason: 'History', reference: taskUrl(), at: bodyTime }];
  state.executionHistory = [state.execution];
  state.requirementsHistory = [{ requirements: state.requirements, reference: taskUrl(), at: bodyTime }];
  state.delivery = { pr: 17, sha: candidateSha, at: bodyTime };
  const addUnknown = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(addUnknown);
    else if (value && typeof value === 'object') {
      Object.values(value).forEach(addUnknown);
      Object.assign(value, { futureField: { retained: true } });
    }
  };
  addUnknown(state);
  const body = ownerGithubBody.replaceBodyState(canonicalText, state);
  const parsed = ownerGithubBody.readBodyState(body, state.issue)!;
  expect(parsed).toEqual(state);
  expect(ownerGithubBody.readBodyState(ownerGithubBody.replaceBodyState(body, parsed), state.issue)).toEqual(state);
  const future = body.replace('"schemaVersion": 1', '"schemaVersion": 2');
  expect(ownerGithubBody.readBodyState(future, state.issue)?.schemaVersion).toBe(2);
  const message = 'metadata written by a newer factory; update the runtime';
  expect(() => ownerGithubBody.replaceBodyState(future, state)).toThrow(message);
  state.schemaVersion = 2;
  expect(() => ownerGithubBody.replaceBodyState(body, state)).toThrow(message);
});
