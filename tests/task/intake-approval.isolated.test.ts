import { afterEach, expect, it, vi } from 'vitest';
import * as github from '../../src/github/github-graphql.js';
import { intakeStatus, requireIntakeApproval, requireScopeChangeApproval } from '../../src/task/intake-approval.js';

afterEach(() => vi.restoreAllMocks());

const policy = { repository: 'team/target', trustedApprovers: ['Maintainer'] };
const issue = { number: 42, body: 'Approved work' };
const label = 'i247:ready';
const time = '2026-12-01T12:00:00Z';
const ready = { createdAt: time, label: { name: label }, actor: { login: 'maintainer' } };
function history(nodes: unknown[], lastEditedAt: string | null = null, startCursor: string | null = null, body = issue.body) {
  return { repository: { issue: { body, lastEditedAt, timelineItems: {
    nodes, pageInfo: { hasPreviousPage: startCursor !== null, startCursor },
  } } } };
}

it('applies ordinary READY without reading label history', () => {
  const read = vi.spyOn(github, 'githubGraphqlRequest');
  expect(intakeStatus({ repository: policy.repository }, issue, label, true).approved).toBe(true);
  expect(intakeStatus(policy, issue, label, false).approved).toBe(false);
  expect(read).not.toHaveBeenCalled();
});

it('uses the latest READY across history pages and requires a new event after an edit', () => {
  const read = vi.spyOn(github, 'githubGraphqlRequest')
    .mockReturnValueOnce(history([null, { ...ready, label: { name: 'other' } }], null, 'next'))
    .mockReturnValueOnce(history([ready], '2026-12-01T11:59:59Z'));
  expect(requireIntakeApproval(policy, issue, label)).toMatch(/^[a-f0-9]{64}$/);
  expect(read.mock.lastCall?.[1]).toEqual({ owner: 'team', name: 'target', issue: 42, before: 'next' });
  read.mockReturnValueOnce(history([ready, { ...ready, actor: { login: 'other' } }]));
  expect(intakeStatus(policy, issue, label, true)).toMatchObject({ provenance: 'external', approved: false });
  read.mockReturnValueOnce(history([ready], time));
  expect(() => requireIntakeApproval(policy, issue, label)).toThrow('after the latest issue edit');
  read.mockReturnValueOnce(history([ready, { ...ready, actor: null }]));
  expect(intakeStatus(policy, issue, label, true).approved).toBe(false);
  read.mockReturnValueOnce(history([ready], null, null, 'Concurrent edit'));
  expect(intakeStatus(policy, issue, label, true).approved).toBe(false);
  read.mockReturnValueOnce(history([]));
  expect(intakeStatus(policy, issue, label, true).approved).toBe(false);
  read.mockReturnValue(history([], null, 'stalled'));
  expect(intakeStatus(policy, issue, label, true).approved).toBe(false);
  expect(intakeStatus({ repository: policy.repository }, { ...issue, body: '' }, label, true).approved).toBe(false);
});

it('requires confirmed history for an ordinary scope change and still enforces configured trust', () => {
  const read = vi.spyOn(github, 'githubGraphqlRequest').mockReturnValue(history([]));
  expect(() => requireScopeChangeApproval({ repository: policy.repository }, issue, label, 'old')).toThrow('could not confirm');
  read.mockReturnValue(history([{ ...ready, actor: { login: 'other' } }]));
  expect(() => requireScopeChangeApproval(policy, issue, label, 'old')).toThrow('untrusted GitHub user other');
  read.mockReturnValue(history([ready], '2026-12-01T11:59:59Z'));
  expect(requireScopeChangeApproval(policy, issue, label, 'old')).toMatch(/^[a-f0-9]{64}$/);
});
