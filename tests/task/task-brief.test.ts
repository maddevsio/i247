import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateAdvisory } from '../../src/bootstrap/advisory.js';
import { taskBrief } from '../../src/task/task-brief.js';
type Status = Parameters<typeof taskBrief>[0];
const context = { project: 'second-target', config: 'examples/two targets.yaml' };
const brief = (value: Status) => taskBrief(value, context);
const status = (): Status => ({
  issue: 45, bodyVersion: 3, cycle: 2, nativeState: 'open', phase: 'blocked', owner: 'worker',
  reason: 'Waiting for dependency', next: 'Inspect dependency', trigger: 'Dependency result', reported: null,
  url: 'https://example.test/issues/45', sourceRefs: ['https://example.test/issues/45'],
  execution: { assignmentId: 'current', workCycle: 2, input: 'input', output: 'output', resources: [],
    startedAt: '2026-01-01T00:00:00Z', progressedAt: '2026-01-02T00:00:00Z', checkpointDue: null,
    progress: 'Implemented formatter', wait: 'Dependency owner', next: 'Await reply' },
  progress: { revision: 'a'.repeat(40), timestamp: '2026-01-02T00:00:00Z', refs: ['https://example.test/pull/1'] },
  advisory: evaluateAdvisory({ reference: 'https://example.test/issues/45', assignmentId: null, owner: null, execution: null, progressLimitMs: null, dependencies: null, active: null }, 0),
  decisions: [{ scope: 'TASK-REVIEW', purpose: 'review', decision: null }],
} as Status);

describe('task brief', () => {
  it('selects current execution and links without inlining history', () => {
    const input = status();
    const withHistory = { ...input, executionHistory: Array.from({ length: 500 }, () => input.execution!) };
    const output = brief(withHistory);

    expect(output).toMatchObject({ issue: 45, version: 3, cycle: 2, phase: 'blocked',
      owner: 'worker', wait: 'Dependency owner', next: 'Inspect dependency', ownerNext: 'Await reply', nextCommand: null,
      progress: 'Implemented formatter', decisions: [{ verdict: 'unknown' }],
      links: ['https://example.test/issues/45', 'https://example.test/pull/1'], fullCommand: `i247 task-status --issue 45 --format json --config '${resolve(context.config)}'` });
    expect(output).not.toHaveProperty('executionHistory');
  });
  it('keeps missing facts unknown and preserves native closed state', () => {
    const input = status();
    input.execution = null;
    input.progress = null;
    input.nativeState = 'closed';
    expect(brief(input)).toMatchObject({ state: 'closed', wait: null, progress: null,
      progressedAt: null, checkpointDue: null, revision: null, next: 'Inspect dependency' });
  });
  it('preserves an independent blocked verdict and its reason and evidence', () => {
    const input = status();
    const decision: NonNullable<Status['decisions'][number]['decision']> = {
      id: 'decision', pr: 1, assignmentId: 'reviewer', purpose: 'review', role: 'reviewer',
      sessionId: 'review-session', sha: 'a'.repeat(40), requirementsHash: 'b'.repeat(64), workCycle: 2, scope: ['TASK-REVIEW'],
      verdict: 'blocked', evidence: ['https://example.test/review'], reason: 'Needs independent evidence',
      at: '2026-01-02T00:00:00Z', revokedAt: null };
    input.decisions[0].decision = decision;
    expect(brief(input).decisions[0]).toMatchObject({ verdict: 'blocked', reason: 'Needs independent evidence',
      evidence: ['https://example.test/review'] });
  });
  it('retains long Unicode progress without imposing a serialized size budget', () => {
    const input = status();
    input.execution!.progress = `${'😀'.repeat(300)} Blocked: waiting for security review`;
    const output = brief(input);

    expect(output.progress).toBe(input.execution!.progress);
    input.execution!.progress = `${'😀'.repeat(3000)} Blocked: waiting for security review`;
    expect(brief(input).progress).toBe(input.execution!.progress);
  });
  it('preserves tested advisory observations and conflict details with incomplete inputs', () => {
    const input = status();
    input.advisory = evaluateAdvisory({ reference: input.url, assignmentId: 'current', owner: 'worker', progressLimitMs: null,
      execution: { startedAt: null, progressedAt: null, checkpointDue: null, wait: 'Await owner', next: 'Coordinate', resources: ['schema'] },
      dependencies: { items: [], complete: false }, active: { items: [{ assignmentId: 'other-id', owner: 'other', reference: 'https://example.test/other', resources: ['schema'] }], complete: false } }, 0);
    const advisory = brief(input).advisory;
    expect(advisory).toEqual(input.advisory);
    expect(advisory).toMatchObject({ overdue: { state: 'unknown' }, wait: { state: 'yes', detail: 'Await owner' },
      conflicts: { state: 'yes', matches: [{ resource: 'schema', owner: 'other', reference: 'https://example.test/other' }] }, admission: { state: 'no' } });
    input.advisory = evaluateAdvisory({ reference: input.url, assignmentId: 'current', owner: 'worker', execution: null, progressLimitMs: null, dependencies: null, active: null }, 0);
    expect(brief(input).advisory).toMatchObject({ conflicts: { state: 'unknown' }, admission: { state: 'unknown' } });
  });
  it('resolves and quotes apostrophes in the selected context', () => {
    const output = taskBrief(status(), { project: 'fixture', config: "owner's.yaml" });
    expect(output.fullCommand).toContain(`--config '${resolve("owner")}'\\''s.yaml'`);
  });
  it('keeps full essential facts for the renderer to shorten', () => {
    const input = status();
    input.reason = 'blocker'.repeat(2000);
    expect(brief(input).reason).toBe(input.reason);
  });
});
