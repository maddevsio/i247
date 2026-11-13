import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as metadata from '../../src/github/github-body.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { updateGithubTask } from '../../src/github/github-update.js';
import { resolvedDecision, decisionsFor } from '../../src/config/decisions.js';
import { historyProtection } from '../../src/runtime/history-protection.js';
import { boundHistory } from '../../src/github/github-history.js';
import * as publication from '../../src/publication/publication-state.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import * as github from '../fixtures/github-fixture.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { VerbRefusal } from '../../src/cli/verb-refusal.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof github.githubFixture>;
let missingGit = false;
const oldHeads = ['1', '2', '3', '4', '5'].map(value => value.repeat(40));
const base = 'c'.repeat(40);
beforeEach(() => {
  vi.mocked(execFileSync).mockReset(); f = github.githubFixture(); missingGit = false;
  vi.useFakeTimers(); vi.setSystemTime('2026-11-11T12:00:00Z');
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    if (missingGit) throw new Error('Objects unavailable');
    if (args!.includes('--remerge-diff')) return '';
    if (args![0] === 'show') return `${oldHeads[4]} ${base}`;
    return args![1] === oldHeads[4] ? 'd'.repeat(40) : base;
  });
  Object.assign(f.pull, { base: { sha: base } });
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push(
    { id: 'REVIEW', source: 'review', meaning: 'Independent review', next: 'Review', requiredForDelivery: true },
    { id: 'ACCEPTANCE', source: 'decision', meaning: 'Product acceptance', next: 'Accept', requiredForDelivery: true });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const settings = () => ({ ...f.config.projects.example.githubReadiness!, root: '/controlled/repository' });
const actor = (role: string) => ({ role, sessionId: f.state().decisionAssignments.find(a => a.role === role)!.sessionId });

function historyBody(state: metadata.BodyState) {
  const execution = state.decisions.map(decision => `| ${decision.sha} | ${decision.reason} |`).join('\n');
  return `<!-- project-24-7:execution:start -->\n${execution}\n<!-- project-24-7:execution:end -->\n\n${metadata.metadataStart}\n<details><summary>Production metadata v1 (managed)</summary>\n\n\`\`\`json\n${JSON.stringify(state, null, 2)}\n\`\`\`\n</details>\n${metadata.metadataEnd}\n\n${state.requirements.snapshot}`;
}

function live111Shape() {
  const state: metadata.BodyState = github.canonicalState();
  const prose = github.canonicalText.padEnd(1500, 'p');
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(prose).digest('hex'), snapshot: prose };
  state.decisionAssignments = ['reviewer', 'acceptor'].map((role, index) => ({ ...state.assignment!, id: `assigned-${role}`, owner: `${role}-8`, role, sessionId: `${role}-session`.padEnd(110, 's'), scope: [index ? 'ACCEPTANCE' : 'REVIEW'] }));
  state.progress = { sha: candidateSha, requirementsHash: state.requirements.hash, role: 'implementer', sessionId: actors.implementer.sessionId, assignmentId: state.assignment!.id, operationId: 'result-current', workCycle: 1,
    reason: 'Current candidate '.repeat(20), next: 'Review current head', trigger: 'Candidate', evidence: [f.pull.html_url], slices: [], at: github.bodyTime,
    outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Current result '.repeat(30), evidence: [f.pull.html_url] }] };
  for (let head = 0; head < 5; head++) for (const assigned of state.decisionAssignments) {
    const id = `${assigned.role}-${head}`;
    state.decisions.push({ id, assignmentId: assigned.id, purpose: assigned.role === 'reviewer' ? 'review' : 'acceptance', role: assigned.role, sessionId: assigned.sessionId,
      pr: 17, sha: oldHeads[head], requirementsHash: state.requirements.hash, workCycle: 1, scope: assigned.scope, verdict: 'passed', evidence: [f.pull.html_url], reason: 'd'.repeat(500), at: `2026-01-0${head + 1}T00:00:00.000Z`, revokedAt: null });
    for (const requestId of [id, `comment-${id}`]) state.requests.push({ id: requestId, digest: 'a'.repeat(64), tool: 'github.decision', operation: JSON.stringify({ historical: '' }),
      publication: { pr: 17, sha: oldHeads[head], workCycle: 1, status: 'published', error: null } });
  }
  state.requests.push({ id: 'result-current', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'published', error: null } }, { id: 'other-completed', digest: 'a'.repeat(64), publication: null });

  f.issues.get(8)!.body = github.sizedHistoryBody(state.requests.slice(0, 20), () => historyBody(state), 58185);
  return state;
}
const publish = (command: string, role: string, verdict: string) => runTaskVerb(f.config, actor(role), { command, projectId: 'example', issue: 8, pr: 17, verdict, notes: '## Checked\n\n' + 'Verified candidate behavior. '.repeat(20) });
const checkpoint = () => updateGithubTask(f.config, actors.implementer, github.checkpointRequest(f.state(), 'new-checkpoint'));

function holdDecision(state: metadata.BodyState, decisionId: string) {
  const recovery = state.requests.find(r => r.id === 'other-completed')!;
  recovery.operation = JSON.stringify({ decisionId });
  recovery.command = { verb: 'task-update', issue: 8, alias: 'implementer-8', role: 'implementer', sessionId: actors.implementer.sessionId, startedAt: github.bodyTime, finishedAt: null, exit: null, recovery: 'Original unfinished operation' };
}

it('publishes review and decide below target from a 58 KB history with 22 requests and 10 old decisions', () => {
  live111Shape();
  expect(Buffer.byteLength(f.issues.get(8)!.body)).toBe(58185);
  expect(f.state().requests).toHaveLength(22); expect(f.state().decisions).toHaveLength(10);
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) expect(Buffer.byteLength(f.issues.get(8)!.body)).toBeLessThanOrEqual(60000); });
  publish('review', 'reviewer', 'approve');
  expect(f.state().decisions.some(d => d.id === 'reviewer-0')).toBe(false);
  expect(f.state().requests.some(r => r.id === 'comment-reviewer-0')).toBe(false);
  expect(resolvedDecision(settings(), f.state(), 'acceptance', 'ACCEPTANCE', candidateSha, base).carriedFrom).toBe(oldHeads[4]);
  publish('decide', 'acceptor', 'accept');
  const current = f.state().decisions.filter(d => d.sha === candidateSha);
  expect(current.map(d => d.purpose)).toEqual(['review', 'acceptance']);
  expect(current.every(d => d.verdict === 'passed')).toBe(true);
  expect(f.comments.get(17)).toHaveLength(2);
});

it('keeps carry-over receipts and their requests during unrelated byte-pressure writes', () => {
  live111Shape(); checkpoint();
  for (const role of ['reviewer', 'acceptor']) {
    expect(f.state().decisions.some(d => d.id === `${role}-4`)).toBe(true);
    expect(f.state().requests.some(r => r.id === `comment-${role}-4`)).toBe(true);
  }
  expect(f.state().decisions.some(d => d.id === 'reviewer-0')).toBe(false);
});

it.each(['objects', 'base'])('keeps potential carry-over evidence when %s facts are unavailable', missing => {
  live111Shape(); missingGit = missing === 'objects';
  if (missing === 'base') Reflect.deleteProperty(f.pull, 'base');
  const protection = historyProtection(settings(), f.state());
  expect([...protection.carried]).toEqual(['reviewer-4', 'acceptor-4']);
  checkpoint();
  expect(f.state().decisions.filter(d => d.sha === oldHeads[4])).toHaveLength(2);
  expect(resolvedDecision(settings(), f.state(), 'review', 'REVIEW', candidateSha, missing === 'base' ? undefined : base).decision).toBeNull();
});

it('does not protect opted-out or unconfigured old roles', () => {
  live111Shape();
  const policy = { ...decisionsFor(settings()).review, carryOverOnBaseMerge: false };
  const protection = historyProtection({ ...settings(), decisions: { review: policy } }, f.state());
  expect(protection.carried.size).toBe(0);
  expect(protection.heads.get(17)).toBe(candidateSha);
});

it('names the largest protected fields on one line before any review mutation', () => {
  live111Shape(); f.config.projects.example.githubReadiness!.metadataBudgetBytes = 1000;
  let failure: unknown;
  try { publish('review', 'reviewer', 'approve'); } catch (error) { failure = error; }
  expect(failure).toBeInstanceOf(VerbRefusal);
  expect((failure as Error).message).toMatch(/largest protected fields [A-Za-z]+=\d+ bytes, [A-Za-z]+=\d+ bytes, [A-Za-z]+=\d+ bytes/);
  expect((failure as Error).message).not.toMatch(/[\r\n]/);
  expect(f.calls.some(call => call.patch)).toBe(false);
  expect(f.comments.get(17)).toBeUndefined();
});

it('keeps current-head decisions and unfinished superseded receipts with referenced recovery facts', () => {
  const state = live111Shape();
  const unfinished = state.requests.find(r => r.id === 'acceptor-4')!;
  unfinished.publication!.status = 'superseded';
  unfinished.operation = JSON.stringify({ decisionId: 'acceptor-0', requestId: 'other-completed' });
  unfinished.command = { verb: 'decide', issue: 8, alias: 'acceptor-8', role: 'acceptor', sessionId: actor('acceptor').sessionId, startedAt: github.bodyTime, finishedAt: null, exit: null, recovery: 'Retry original decision' };
  const current = { ...state.decisions.find(d => d.id === 'reviewer-4')!, id: 'current-review', sha: candidateSha };
  state.decisions.push(current);
  state.requests.push({ id: current.id, digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'published', error: null } });
  f.issues.get(8)!.body = historyBody(state);
  f.config.projects.example.githubReadiness!.metadataBudgetBytes = 40000;
  checkpoint();
  expect(f.state().decisions.map(d => d.id)).toEqual(expect.arrayContaining(['current-review', 'acceptor-0', 'acceptor-4']));
  expect(f.state().requests.map(r => r.id)).toEqual(expect.arrayContaining(['current-review', 'acceptor-4', 'other-completed']));
  expect(f.state().requests.find(r => r.id === 'acceptor-4')!.command!.finishedAt).toBeNull();
  expect(f.state().decisions.some(d => d.id === 'reviewer-0')).toBe(false);
  expect(Buffer.byteLength(f.issues.get(8)!.body)).toBeLessThanOrEqual(40000);
});

it('does not prune or publish when the native current head is malformed', () => {
  live111Shape(); f.pull.head.sha = 'unavailable';
  const before = f.issues.get(8)!.body;
  expect(() => checkpoint()).toThrow();
  expect(f.calls.some(call => call.patch)).toBe(false);
  expect(f.issues.get(8)!.body).toBe(before);
});

it.each(['failed', 'revoked'])('does not revive an older approval when pruning a later %s decision', mode => {
  const state = live111Shape();
  const earlier = state.decisions.find(d => d.id === 'reviewer-3')!;
  earlier.sha = oldHeads[4];
  for (const id of [earlier.id, `comment-${earlier.id}`]) state.requests.find(r => r.id === id)!.publication!.sha = oldHeads[4];
  const latest = state.decisions.find(d => d.id === 'reviewer-4')!;
  if (mode === 'failed') latest.verdict = 'failed';
  else { latest.sha = 'e'.repeat(40); latest.revokedAt = github.bodyTime; }
  holdDecision(state, earlier.id);
  f.issues.get(8)!.body = historyBody(state);
  f.config.projects.example.githubReadiness!.metadataBudgetBytes = 30000;
  expect(resolvedDecision(settings(), f.state(), 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  checkpoint();
  expect(f.state().decisions.map(d => d.id)).toEqual(expect.arrayContaining([earlier.id, latest.id]));
  expect(f.state().decisions.some(d => d.id === 'reviewer-0')).toBe(false);
  expect(resolvedDecision(settings(), f.state(), 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  const pruned = f.state();
  const protection = historyProtection(settings(), pruned);
  while (boundHistory(pruned, undefined, protection.heads, true, protection.carried)) {
    expect(resolvedDecision(settings(), pruned, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  }
});

it.each(['checkpoint', 'retirement'].flatMap(writer => [27000, 33000].map(budget => ({ writer, budget }))))('keeps the effective failure behind a revoked marker through $writer at $budget bytes', ({ writer, budget }) => {
  const state = live111Shape();
  const earlier = state.decisions.find(d => d.id === 'reviewer-2')!;
  const failed = state.decisions.find(d => d.id === 'reviewer-3')!;
  const latest = state.decisions.find(d => d.id === 'reviewer-4')!;
  for (const entry of [earlier, failed]) {
    entry.sha = oldHeads[4];
    for (const id of [entry.id, `comment-${entry.id}`]) state.requests.find(r => r.id === id)!.publication!.sha = oldHeads[4];
  }
  failed.verdict = 'failed';
  latest.revokedAt = github.bodyTime;
  holdDecision(state, earlier.id);
  expect(resolvedDecision(settings(), state, 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
  f.issues.get(8)!.body = historyBody(state);
  f.config.projects.example.githubReadiness!.metadataBudgetBytes = budget;
  const write = () => writer === 'checkpoint' ? checkpoint() : publication.retirePublications(readinessForIssue(settings(), 8), 8);
  if (budget === 27000) {
    expect(write).toThrow('cannot fit 27000-byte target');
    expect(f.calls.some(call => call.patch)).toBe(false);
  } else {
    write();
    expect(Buffer.byteLength(f.issues.get(8)!.body)).toBeLessThanOrEqual(budget);
    expect(f.state().decisions.some(d => d.id === 'reviewer-0')).toBe(false);
  }
  expect(f.state().decisions.map(d => d.id)).toEqual(expect.arrayContaining([latest.id, failed.id]));
  expect(f.state().decisions.map(d => d.id)).toContain(earlier.id);
  expect(resolvedDecision(settings(), f.state(), 'review', 'REVIEW', candidateSha, base).decision).toBeNull();
});
