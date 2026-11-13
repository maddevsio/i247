import { describe, expect, it } from 'vitest';
import { evaluateAdvisory } from '../../src/bootstrap/advisory.js';

const now = Date.parse('2026-01-01T01:00:00Z');
const task = () => ({ reference: 'issue:1', assignmentId: 'a1', owner: 'alice', progressLimitMs: 3600000,
  execution: { startedAt: '2026-01-01T00:00:00Z', progressedAt: '2026-01-01T00:30:00Z', checkpointDue: '2026-01-01T01:00:00Z', wait: null as string | null, next: 'review' as string | null, resources: ['status'] as string[] | null },
  dependencies: { items: [] as { reference: string; satisfied: boolean | null }[], complete: true } as { items: { reference: string; satisfied: boolean | null }[]; complete: boolean } | null,
  active: { items: [] as { assignmentId: string | null; owner: string; reference: string; resources: string[] | null }[], complete: true } as { items: { assignmentId: string | null; owner: string; reference: string; resources: string[] | null }[]; complete: boolean } | null });

describe('advisory decisions', () => {
  it('uses exact checkpoint and progress boundaries without moving the clock', () => {
    const input = task();
    expect(evaluateAdvisory(input, now - 1).overdue.reason).toBe('within_limits');
    expect(evaluateAdvisory(input, now).overdue.reason).toBe('checkpoint_due');
    input.execution.checkpointDue = '2026-01-01T03:00:00Z';
    expect(evaluateAdvisory(input, now + 1800000).overdue.reason).toBe('progress_stale');
    input.execution.progressedAt = null as unknown as string;
    expect(evaluateAdvisory(input, now).overdue.reason).toBe('progress_stale');
  });
  it('keeps missing timing and execution unknown and reports explicit waits', () => {
    const input = task();
    input.execution.wait = 'reviewer'; input.execution.next = null;
    expect(evaluateAdvisory(input, now).wait).toMatchObject({ state: 'yes', detail: 'reviewer', next: 'Resolve wait: reviewer' });
    input.execution.wait = null;
    expect(evaluateAdvisory(input, now).wait.next).toBe('Obtain next checkpoint');
    input.progressLimitMs = null as unknown as number;
    expect(evaluateAdvisory(input, now - 1).overdue.state).toBe('unknown');
    input.execution.startedAt = null as unknown as string; input.execution.progressedAt = null as unknown as string;
    input.execution.checkpointDue = null as unknown as string;
    expect(evaluateAdvisory(input, now).overdue.state).toBe('unknown');
    expect(evaluateAdvisory({ ...input, execution: null }, now).wait.state).toBe('unknown');
  });
  it('admits independent work and identifies only actual resource conflicts', () => {
    const input = task();
    input.active = { items: [{ assignmentId: 'a2', owner: 'bob', reference: 'issue:2', resources: ['other'] }], complete: true };
    input.active.items.push({ assignmentId: 'a1', owner: 'alice', reference: 'issue:1', resources: ['status'] });
    expect(evaluateAdvisory(input, now).admission.state).toBe('yes');
    input.active.items.push({ assignmentId: 'a3', owner: 'carol', reference: 'issue:3', resources: ['status'] });
    input.active.complete = false;
    const result = evaluateAdvisory(input, now);
    expect(result.conflicts.matches).toEqual([{ resource: 'status', owner: 'carol', reference: 'issue:3' }]);
    expect(result.admission).toMatchObject({ state: 'no', reason: 'resource_conflict', references: ['issue:3'] });
  });
  it('responds to dependency changes and preserves unknown inputs', () => {
    const input = task(); input.dependencies = { items: [{ reference: 'issue:4', satisfied: false }], complete: true };
    expect(evaluateAdvisory(input, now).admission).toMatchObject({ state: 'no', references: ['issue:4'] });
    input.dependencies.items[0]!.satisfied = null;
    expect(evaluateAdvisory(input, now).admission.state).toBe('unknown');
    input.dependencies.items[0]!.satisfied = true;
    expect(evaluateAdvisory(input, now).admission.state).toBe('yes');
    input.dependencies = null; input.active = null;
    expect(evaluateAdvisory(input, now).conflicts.state).toBe('unknown');
    expect(evaluateAdvisory(input, now).admission.state).toBe('unknown');
    input.dependencies = { items: [], complete: true }; input.active = { items: [{ assignmentId: 'a2', owner: 'bob', reference: 'issue:2', resources: null }], complete: true };
    expect(evaluateAdvisory(input, now).conflicts.state).toBe('unknown');
    input.active = { items: [{ assignmentId: null, owner: 'unknown', reference: 'issue:5', resources: ['status'] }], complete: true };
    expect(evaluateAdvisory(input, now).conflicts.state).toBe('unknown');
    input.active = { items: [], complete: true };
    expect(evaluateAdvisory({ ...input, assignmentId: null }, now).conflicts.state).toBe('unknown');
    input.execution.resources = null;
    expect(evaluateAdvisory(input, now).conflicts.state).toBe('unknown');
    expect(evaluateAdvisory({ ...input, owner: null }, now).admission.state).toBe('unknown');
  });
});
