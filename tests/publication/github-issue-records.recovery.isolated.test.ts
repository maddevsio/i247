import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as graphql from '../../src/github/github-graphql.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { githubBodyByteLimit } from '../../src/github/body-budget.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { checkpointParts, checkpointRecord, parseCommentRecord, renderCommentRecord } from '../../src/publication/github-comment-record.js';
import { issueProtocolState, issueRecordAnchor } from '../../src/publication/github-issue-records.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { githubFixture, pendingPublicationState } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

function fixture() {
  vi.mocked(execFileSync).mockReset();
  const f = githubFixture();
  const issue = f.issues.get(8)!;
  const migrate = (mode: 'comments' | 'body' = 'comments') => migrateIssueRecords(f.config, actors.coordinator, 8, mode);
  const observe = () => issueProtocolState(readinessForIssue(f.config.githubReadiness!, 8), { ...issue })!;
  return { f, issue, migrate, observe };
}

it('retains large protected state and a pending publication across multipart conversion and rollback', () => {
  const { f, issue, migrate, observe } = fixture();
  const input = { projectId: 'example', issue: 8, expectedVersion: observe().version, requestId: 'large-result',
    action: 'progress', pr: 17, workCycle: 1, progress: { sha: candidateSha, notes: 'x'.repeat(25_500),
      reason: 'Verified result', next: 'Review', trigger: 'Candidate', evidence: [f.pull.html_url], slices: [] } };
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) throw new Error('Lost result PATCH response');
  });
  expect(() => updateGithubTask(f.config, actors.implementer, input)).toThrow('Canonical write failed or uncertain');
  const body = issue.body;
  const protectedState = observe();
  expect(Buffer.byteLength(body)).toBeLessThanOrEqual(githubBodyByteLimit);
  expect(protectedState.requests[0].publication?.status).toBe('pending');
  expect(Buffer.byteLength(renderCommentRecord(checkpointRecord(protectedState, 'a'.repeat(64)), ''))).toBeGreaterThan(githubBodyByteLimit);

  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8/comments')) throw new Error('Lost checkpoint part response');
  });
  expect(migrate).toThrow('Lost checkpoint part response');
  expect(issue.body).toBe(body);
  f.afterWrite();
  expect(migrate()).toMatchObject({ changed: true, mode: 'comments' });
  const comments = f.comments.get(8)! as { body: string }[];
  expect(comments.map(comment => parseCommentRecord(comment.body))).toMatchObject([
    { kind: 'checkpoint-part', index: 0 }, { kind: 'checkpoint-part', index: 1 }, { kind: 'checkpoint-part', index: 2 },
  ]);
  expect(comments.every(comment => Buffer.byteLength(comment.body) <= githubBodyByteLimit)).toBe(true);
  const retained = { progress: protectedState.progress, requests: protectedState.requests };
  expect(observe()).toMatchObject(retained);
  expect(migrate('body')).toMatchObject({ changed: true, mode: 'body' });
  expect(observe()).toMatchObject(retained);
});

it('refuses a torn or inconsistent multipart checkpoint instead of exposing partial ownership', () => {
  const { f, issue, observe } = fixture();
  const generation = 'a'.repeat(64);
  const state = pendingPublicationState('pending');
  state.requests[0].operation = JSON.stringify({ notes: 'x'.repeat(48_000) });
  const checkpoint = checkpointRecord(state, generation);
  const parts = checkpointParts(checkpoint, renderCommentRecord(checkpoint, ''));
  issue.body = issueRecordAnchor(generation);
  const replace = (records: Parameters<typeof renderCommentRecord>[0][]) => {
    f.comments.set(8, records.map((record, index) => ({ id: index + 1, body: renderCommentRecord(record, ''),
      html_url: issue.html_url + `#issuecomment-${index + 1}`, user: { login: 'blitz-1306' } })));
  };
  replace(parts.slice(0, 1));
  expect(observe).toThrow('checkpoint unavailable');
  const first = parts[0];
  replace([{ ...first, index: first.total }]);
  expect(observe).toThrow('Invalid canonical checkpoint part index');
  replace([first, { ...first, data: 'conflicting contents' }]);
  expect(observe).toThrow('Invalid canonical checkpoint part index');
  replace([{ ...first, data: 'damaged contents' }, ...parts.slice(1)]);
  expect(observe).toThrow('parts do not match their digest');
  const wrong = { ...checkpoint, generation: 'b'.repeat(64) };
  replace(checkpointParts(checkpoint, renderCommentRecord(wrong, '')));
  expect(observe).toThrow('parts do not match their issue and generation');
  replace([checkpoint, first]);
  expect(observe).toThrow('Conflicting canonical issue record checkpoint');
});

it.each([false, true])('uses the requirements digest during an optional history failure and honors rate limits (%s)', rateLimited => {
  const { f, issue, migrate, observe } = fixture();
  migrate();
  issue.body += '\nRevised requirement.';
  const transport = graphql.githubGraphqlRequest;
  const lookup = vi.spyOn(graphql, 'githubGraphqlRequest').mockImplementation((query, ...args) => {
    if (!query.includes('userContentEdits')) return transport(query, ...args);
    if (rateLimited) throw new GithubRateLimit('GitHub rate limit');
    throw new Error('Optional GitHub history unavailable');
  });
  try {
    const reconcile = () => updateGithubTask(f.config, actors.implementer, { projectId: 'example', issue: 8,
      expectedVersion: observe().version, requestId: 'reconcile-after-edit', action: 'reconcile' });
    if (rateLimited) {
      expect(reconcile).toThrow('GitHub rate limit');
      expect(observe().requests).toEqual([]);
    } else {
      expect(reconcile()).toMatchObject({ status: 'recorded' });
      expect(observe().requirements).toMatchObject({ hash: requirements(issue.body).hash });
      expect(observe().requirements).not.toHaveProperty('editId');
    }
  } finally { lookup.mockRestore(); }
});

it('does not treat malformed managed metadata markers as a requirements edit', () => {
  const { issue, migrate, observe } = fixture();
  migrate();
  issue.body += '\n<!-- project-24-7:metadata:start -->\n';
  expect(observe).toThrow('Malformed or duplicate managed metadata markers');
});
