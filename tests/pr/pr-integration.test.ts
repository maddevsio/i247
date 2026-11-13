import * as ownerPrStatusFixture from '../fixtures/pr-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerPrStatus from '../../src/pr/pr-status.js';


it('prioritizes live default-base instructions and keeps absent ancestry unknown', () => {
const original = vi.mocked(execFileSync).getMockImplementation()!;
vi.mocked(execFileSync).mockImplementation((...args) => String(args[1]![1]).includes('/compare/') ? JSON.stringify({ behind_by: 2 }) : original(...args));
expect(ownerPrStatusFixture.status()).toMatchObject({ wait: 'behind main — Implementer', next: 'merge origin/main and resolve conflicts; rerun CI, task-result' });
ownerPrStatusFixture.prState.current.base.ref = 'release';
expect(ownerPrStatusFixture.status().next).toBe('merge origin/release and resolve conflicts; rerun CI, task-result');
delete (ownerPrStatusFixture.prState.current as { base?: unknown }).base;
expect(ownerPrStatusFixture.status().wait).toContain('Base ancestry unknown');
ownerPrStatusFixture.prState.current.state = 'closed';
expect(ownerPrStatusFixture.status().wait).not.toContain('Base ancestry unknown');
});


it.each([
[false, 'clean', '⚠ conflicts with main'],
[true, 'dirty', '⚠ conflicts with main'],
[true, 'behind', 'behind main'],
[null, 'unknown', 'mergeability unknown'],
[true, 'unknown', 'mergeability unknown'],
] as const)('projects native PR integration %s/%s without granting readiness', (mergeable, mergeable_state, message) => {
Object.assign(ownerPrStatusFixture.prState.current, { mergeable, mergeable_state });
const result = ownerPrStatusFixture.status();
expect(result.wait).toContain(message);
expect(result.blockers[0].criterion).toContain(message);
expect(ownerPrStatus.readinessMarkdown(result)).toContain(message);
});

it('defaults clean behind candidates to merge-result freshness while preserving conflict ownership', async () => {
  const { prIntegration } = await import('../../src/pr/pr-integration.js');
  const pull = { mergeable: true, mergeable_state: 'behind' };
  expect(prIntegration(pull, 2)).toBeNull();
  expect(prIntegration({ ...pull, mergeable: false }, 2)).toMatchObject({ owner: 'Implementer', criterion: '⚠ conflicts with main' });
});
