import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { defaultPolicy } from '../../src/config/policy.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { validateNotesLength } from '../../src/config/decision-notes.js';
import { configuration } from '../fixtures/fixture.js';

it('resolves defaults, factory policy and partial project overrides without cross-project leakage', () => {
  const config = configuration();
  const { policy: omitted, ...project } = config;
  expect(omitted).toEqual(defaultPolicy);
  const parsed = parseConfig({ ...project, policy: { decisionNotesCharacters: 18000 }, priorities: ['urgent', 'routine'] });
  const independent = parseConfig({ ...project, id: 'other' });
  expect(parsed.priorities).toEqual(['urgent', 'routine']);
  expect(parsed.policy).toEqual({ ...defaultPolicy, decisionNotesCharacters: 18000 });
  expect(independent.policy).toEqual(defaultPolicy);
  const source = startupContext(parsed, 'implementer', 'example');
  expect(JSON.parse(source) as unknown).toHaveProperty('policy', { decisionNotesCharacters: 18000 });
  expect(renderBriefing(startupContext(parsed, 'reviewer', 'example'))).toContain('policy.decisionNotesCharacters: 18000');
  expect(JSON.parse(startupContext(configuration(), 'implementer', 'example')) as unknown).toHaveProperty('policy', {});
});

it('rejects unknown keys, invalid values and conflicting resolved policies at both levels', () => {
  const config = configuration();
  for (const policy of [{ typo: 1 }, { capacityReuseMs: -1 }, { taskInputBytes: 1.5 },
    { capacityHistoryMs: Number.MAX_SAFE_INTEGER + 1 }, { taskReadyLabel: ' ' }, { taskWaitingLabel: 'x'.repeat(51) },
    { taskReadyLabel: 'waiting' }]) {
    expect(() => parseConfig({ ...config, policy })).toThrow();
    expect(() => parseConfig({ ...config,  ...{ ...config, policy } , id: "example"})).toThrow();
  }
});

it('bounds raw NOTES by the selected character policy before trimming', () => {
  expect(() => validateNotesLength('я'.repeat(16000))).not.toThrow();
  expect(() => validateNotesLength('x'.repeat(16001))).toThrow('16000');
  expect(() => validateNotesLength('  a', 2)).toThrow('actual length 3');
  expect(() => validateNotesLength('   ', 4)).toThrow('must contain');
  expect(() => validateNotesLength('x'.repeat(18000), 18000)).not.toThrow();
});

it('rejects case-only label collisions in factory policy and across project inheritance', () => {
  const config = configuration();
  const { policy: inherited, ...project } = config;
  expect(inherited.taskReadyLabel).toBe('ready');
  for (const [first, second] of [['taskReadyLabel', 'taskWaitingLabel'], ['taskReadyLabel', 'taskBacklogLabel'], ['taskWaitingLabel', 'taskBacklogLabel']]) {
    const policy = { [first]: 'Ready', [second]: 'ready' };
    expect(() => parseConfig({ ...config, policy })).toThrow('Task labels must differ');
    expect(() => parseConfig({ ...project, policy: { [first]: 'Ready', [second]: 'ready' } })).toThrow('Task labels must differ');
  }
});

it('reads CI wait settings from ci and rejects obsolete policy keys and invalid intervals', () => {
  const config = configuration();
  const ci = { waitInitialMs: 20, waitMaxMs: 60, waitTimeoutMs: 600 };
  expect(parseConfig({ ...config, ci }).ci).toMatchObject(ci);
  expect(() => parseConfig({ ...config, ci: { ...ci, waitMaxMs: 10 } })).toThrow('initial interval');
  expect(() => parseConfig({ ...config, ci: { ...ci, waitInitialMs: 0 } })).toThrow('ci.waitInitialMs');
  expect(() => parseConfig({ ...config, policy: { ciWaitInitialMs: 30 } })).toThrow('ciWaitInitialMs');
});
