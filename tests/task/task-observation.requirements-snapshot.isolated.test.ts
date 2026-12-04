import * as native from '../../src/github/github-native.js';
import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { taskStatus } from '../../src/task/task-status.js';
import { candidateSha, configuration } from '../fixtures/fixture.js';
import { bodyTime, canonicalState, taskUrl } from '../fixtures/github-fixture.js';
import { observeTask } from '../../src/task/task-observation.js';
import { metadataEnd, metadataStart, replaceBodyState } from '../../src/publication/github-body.js';

const root = taskUrl();
const settings = () => readinessForIssue(configuration().githubReadiness!, 8);

const issueUrl = 'https://api.github.com/repos/maddevsio/i247/issues/8';

function snapshotRecord(snapshot: string, commentId: number) {
  const hash = createHash('sha256').update(snapshot).digest('hex');
  return {
    pointer: { algorithm: 'sha256', hash, bytes: Buffer.byteLength(snapshot), commentId },
    comment: { id: commentId, issue_url: issueUrl, user: { login: settings().bodyWriter },
      body: `<!-- project-24-7:requirements-snapshot:v1 ${hash} -->\n\n**Recorded requirements snapshot**\n\n${snapshot}` },
  };
}

function scenario(text = 'Edit and review this requirement.') {
  const state = canonicalState();
  const live = `## Outcome\r\n\r\n${text}\r\n`;
  const current = snapshotRecord(live, 101);
  const archived = snapshotRecord(state.requirements.snapshot, 102);
  const reviewer = { ...state.assignment!, id: 'review-1', role: 'reviewer', sessionId: 'independent' };
  state.decisionAssignments.push(reviewer);
  state.decisions.push({ id: 'decision-1', pr: 17, assignmentId: reviewer.id, purpose: 'review', role: reviewer.role,
    sessionId: reviewer.sessionId, sha: candidateSha, requirementsHash: archived.pointer.hash, workCycle: reviewer.workCycle,
    scope: reviewer.scope, verdict: 'passed', evidence: [root], reason: 'Reviewed prior requirements.', at: bodyTime, revokedAt: null });
  const history = { requirements: archived.pointer, reference: root, at: bodyTime };
  const wire = { ...state, schemaVersion: 2, requirementsStorage: 'issue-comment-v1', requirements: current.pointer, requirementsHistory: [history, history] };
  const issue = { number: 8, title: 'Snapshot issue', html_url: root, updated_at: bodyTime, state: 'open', labels: [], body: '' };
  const render = () => {
    issue.body = `${metadataStart}\n\`\`\`json\n${JSON.stringify(wire)}\n\`\`\`\n${metadataEnd}\n\n${live}`;
  };
  render();

  const getComment = vi.fn((id: string) => id === '101' ? current.comment : archived.comment);
  vi.spyOn(native, 'githubNativeExec').mockImplementation((command, args) => {
    if (command !== 'gh' || args!.some(arg => ['PATCH', 'POST', 'PUT', 'DELETE', '--method'].includes(arg))) throw new Error('Only GitHub reads are allowed');
    const match = /^repos\/maddevsio\/i247\/issues\/comments\/(101|102)$/.exec(args![1]);
    if (match) return JSON.stringify(getComment(match[1]));
    if (args![1] === 'repos/maddevsio/i247/issues/8') return JSON.stringify(issue);
    throw new Error('Unexpected GitHub read');
  });
  return { state, live, current, archived, wire, render, issue, getComment };
}

it.each([15800, 42800])('reads exact UTF-8 requirements and preserves assignment and review evidence for %s bytes', bytes => {
  const framingBytes = Buffer.byteLength('## Outcome\r\n\r\n\r\n');
  const s = scenario('Ж'.repeat((bytes - framingBytes) / Buffer.byteLength('Ж')));
  expect(s.wire.requirements.bytes).toBe(bytes);
  const observed = observeTask(settings(), 8);
  expect(observed.metadata?.requirements.snapshot).toBe(s.live);
  expect(observed.metadata?.requirementsHistory.map(entry => entry.requirements)).toEqual([s.state.requirements, s.state.requirements]);
  expect(observed.metadata?.assignment).toEqual(s.state.assignment);
  expect(observed.metadata?.decisionAssignments).toEqual(s.state.decisionAssignments);
  expect(observed.metadata?.decisions).toEqual(s.state.decisions);
  expect(s.getComment.mock.calls).toEqual([['101'], ['102']]);
  expect(taskStatus(observeTask(settings(), 8)).requirements).toContain('Matched');
  s.issue.body += 'Edited in GitHub.\n';
  expect(taskStatus(observeTask(settings(), 8)).requirements).toContain('Changed');
});

it('reads old BODY without retrieving external snapshots', () => {
  const s = scenario();
  s.issue.body = replaceBodyState(s.state.requirements.snapshot, s.state);
  expect(observeTask(settings(), 8).metadata).toEqual(s.state);
  expect(s.getComment).not.toHaveBeenCalled();
});

it.each([
  ['foreign repo', { issue_url: 'https://api.github.com/repos/elsewhere/i247/issues/8' }],
  ['foreign issue', { issue_url: issueUrl.replace(/8$/, '9') }],
  ['foreign author', { user: { login: 'other' } }],
  ['foreign comment', { id: 202 }],
  ['missing header', { body: 'Some prose.' }],
  ['missing comment', null],
])('rejects %s before trusting records', (_name, patch) => {
  const s = scenario();
  s.getComment.mockImplementationOnce(() => {
    if (patch === null) throw new Error('404');
    return { ...s.current.comment, ...patch };
  });
  expect(() => observeTask(settings(), 8)).toThrow('is unavailable or invalid');
});

it.each(['size', 'digest'])('refuses a snapshot with changed %s', change => {
  const s = scenario();
  s.current.comment.body = change === 'size' ? s.current.comment.body + ' ' : s.current.comment.body.replace('Edit', 'Read');
  expect(() => observeTask(settings(), 8)).toThrow('is unavailable or invalid');
});

it('rejects a conflicting digest pointer and publication through the legacy writer', () => {
  const s = scenario();
  s.wire.requirementsHistory[1] = { ...s.wire.requirementsHistory[1], requirements: { ...s.archived.pointer, commentId: 103 } };
  s.render();
  expect(() => observeTask(settings(), 8)).toThrow('Conflicting requirements snapshot pointers');
  expect(() => replaceBodyState(s.issue.body, s.state)).toThrow('requires a configured reader');
});

it.each(['foreign issue', 'null metadata'])('rejects %s before reading comments', kind => {
  const s = scenario();
  if (kind === 'foreign issue') {
    s.wire.issue = root.replace(/8$/, '9');
    s.render();
  } else {
    s.issue.body = s.issue.body.replace(/```json\n.*\n```/, '```json\nnull\n```');
  }
  expect(() => observeTask(settings(), 8)).toThrow(kind === 'foreign issue' ? 'names a different issue' : 'received null');
  expect(s.getComment.mock.calls).toEqual([]);
});
