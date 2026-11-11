import * as publication from '../src/publication-state.js';
import * as observation from '../src/pr-observation.js';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import * as body from '../src/github-body.js';
import type { BodyState } from '../src/github-body.js';
import { updateGithubTask } from '../src/github-update.js';
import { issueRequirements } from '../src/task-observation.js';
import { projectTaskStatus } from '../src/task-status.js';
import { VerbRefusal } from '../src/verb-refusal.js';
import * as fixtures from './github-fixture.js';
import { actors, candidateSha, previousSha } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof fixtures.githubFixture>;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = fixtures.githubFixture(); });

function legacyBody(state: BodyState, prose: string) {
  const snapshot = issueRequirements(prose);
  state.requirements = { algorithm: 'sha256', snapshot, hash: createHash('sha256').update(snapshot).digest('hex') };
  return `${body.metadataStart}\n<details><summary>Production metadata v1 (managed)</summary>\n\n\`\`\`json\n${JSON.stringify(state, null, 2)}\n\`\`\`\n</details>\n${body.metadataEnd}\n\n${prose}`;
}

function issue154Shape() {
  const state = fixtures.canonicalState();
  const prose = fixtures.canonicalText.padEnd(6000, 'p');
  const old = structuredClone(state.requirements);
  state.requirementsHistory = [{ requirements: old, reference: state.issue, at: fixtures.bodyTime }];
  legacyBody(state, prose);
  state.assignmentHistory = Array.from({ length: 5 }, (_, index) => ({ assignment: { ...state.assignment!, id: `past-${index}`, sessionId: `past-worker-${index}`.padEnd(110, 's'), active: false }, binding: null, progress: null, disposition: 'stopped', reason: 'Released owner', reference: state.issue, at: fixtures.bodyTime }));
  state.decisionAssignments = ['reviewer', 'acceptor'].map(role => ({ ...state.assignment!, id: role, owner: role, role, sessionId: role, scope: ['SCOPE'] }));
  state.decisions = Array.from({ length: 4 }, (_, index) => ({ id: `receipt-${index}`, assignmentId: index % 2 ? 'acceptor' : 'reviewer', purpose: index % 2 ? 'acceptance' : 'review', role: index % 2 ? 'acceptor' : 'reviewer', sessionId: index % 2 ? 'acceptor' : 'reviewer', pr: 17, sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [state.issue], reason: 'Independent decision', at: fixtures.bodyTime, revokedAt: null }));
  state.requests = Array.from({ length: 30 }, (_, index) => ({ id: `receipt-${index}`, digest: 'a'.repeat(64), publication: { pr: 17, sha: index < 4 ? candidateSha : previousSha, workCycle: 1, status: 'published', error: null }, operation: JSON.stringify({ note: '' }), ...(index < 18 ? {} : { command: { verb: 'task-update', issue: 8, pr: 17, head: previousSha, alias: 'implementer-8', role: 'implementer', sessionId: actors.implementer.sessionId, startedAt: fixtures.bodyTime, finishedAt: fixtures.bodyTime, exit: 0, recovery: 'Repeat the original task-update command and the same request' } }) }));
  let remaining = 71047 - Buffer.byteLength(legacyBody(state, prose));
  for (let index = 4; index < 18; index++) {
    const count = Math.floor(remaining / (18 - index));
    state.requests[index].operation = JSON.stringify({ note: 'x'.repeat(count) });
    remaining -= count;
  }
  f.issues.get(8)!.body = legacyBody(state, prose);
  return state;
}

const checkpoint = () => ({ projectId: 'sample', issue: 8, expectedVersion: f.state().version, requestId: 'next-write', action: 'checkpoint', assignmentId: 'owned-work', workCycle: 1, progress: null,
  facts: { input: 'Current task', output: 'Result', resources: ['schema'], checkpointDue: null, wait: null, next: 'Validate candidate' } });

it('repairs a 71 KB live-shaped issue on its very next write and preserves protected evidence', () => {
  issue154Shape();
  const before = f.issues.get(8)!.body;
  expect(Buffer.byteLength(before)).toBe(71047);
  let writes = 0;
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) {
      writes++;
      expect(Buffer.byteLength(f.issues.get(8)!.body)).toBeLessThanOrEqual(60000);
    }
  });
  expect(updateGithubTask(f.config, actors.implementer, checkpoint())).toMatchObject({ status: 'recorded' });
  expect(writes).toBe(2);
  expect(f.state().assignment!.id).toBe('owned-work');
  expect(f.state().decisions).toHaveLength(4);
  expect(f.state().requests.length).toBeLessThan(30);
  expect(f.state().requests.at(-1)!.command).toMatchObject({ assignmentId: 'owned-work', finishedAt: expect.any(String), exit: 0 });
  expect(f.state().requests.at(-1)!.command).not.toHaveProperty('sessionId');
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).commands.at(-1)!.sessionId).toBe(actors.implementer.sessionId);
});

it('refuses an impossible protected body before any GitHub mutation', () => {
  const state = fixtures.canonicalState();
  f.issues.get(8)!.body = legacyBody(state, fixtures.canonicalText.padEnd(35000, 'p'));
  expect(() => updateGithubTask(f.config, actors.implementer, checkpoint())).toThrow(VerbRefusal);
  expect(f.calls.every(call => !call.patch)).toBe(true);
  expect(() => updateGithubTask(f.config, actors.implementer, checkpoint())).toThrow('60000-byte target');
});

it('uses an overridden project byte target on the next metadata write', () => {
  issue154Shape();
  f.config.projects.sample.githubReadiness!.metadataBudgetBytes = 40000;
  updateGithubTask(f.config, actors.implementer, checkpoint());
  expect(Buffer.byteLength(f.issues.get(8)!.body)).toBeLessThanOrEqual(40000);
});


it('refuses oversized unmanaged bodies and transport payloads without a GitHub call', () => {
  vi.mocked(execFileSync).mockClear();
  expect(() => publication.retiredPublicationBody({ repository: 'example/repo', metadataBudgetBytes: 500 }, 'x'.repeat(501), 'https://github.com/example/repo/issues/8')).toThrow(VerbRefusal);
  expect(() => observation.github('repos/example/repo/issues/8', { body: 'x'.repeat(65537) })).toThrow(VerbRefusal);
  expect(execFileSync).not.toHaveBeenCalled();
});

it('compacts a live-shaped body before a non-receipt publisher proceeds', () => {
  issue154Shape();
  const original = f.issues.get(8)!.body;
  const prepared = publication.retiredPublicationBody({ ...f.config.projects.sample.githubReadiness!, metadataBudgetBytes: 45000 }, original, fixtures.taskUrl());
  expect(Buffer.byteLength(prepared)).toBeLessThanOrEqual(45000);
  const saved = body.readBodyState(prepared, fixtures.taskUrl())!;
  expect(saved.version).toBe(f.state().version + 1);
  expect(saved.decisions).toHaveLength(4);
});

it('keeps missing historical command identity unknown instead of inventing a session', () => {
  const state = fixtures.canonicalState();
  state.assignment = null; state.binding = null;
  state.requests = [{ id: 'historical', digest: 'a'.repeat(64), publication: null, command: { verb: 'task-start', issue: 8, alias: 'implementer-8', role: 'implementer', assignmentId: 'missing-history', startedAt: fixtures.bodyTime, finishedAt: fixtures.bodyTime, exit: 0 } }];
  f.setState(state);
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).commands[0]).toMatchObject({ sessionId: null, pr: null, head: null, exit: 0 });
});
