import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { defaultPolicy } from '../../src/config/policy.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { validateNotesLength } from '../../src/config/decision-notes.js';
import { configuration } from '../fixtures/fixture.js';

it('resolves defaults, factory policy and partial project overrides without cross-project leakage', () => {
  const config = configuration();
  const { policy: omitted, ...project } = config.projects.example;
  expect(omitted).toEqual(defaultPolicy);
  const parsed = parseConfig({ ...config, policy: { ciWaitInitialMs: 7, decisionNotesCharacters: 18000 }, projects: {
    example: { ...project, priorities: ['urgent', 'routine'], policy: { ciWaitMaxMs: 17 } }, other: project,
  } });
  expect(parsed.policy).toEqual({ ...defaultPolicy, ciWaitInitialMs: 7, decisionNotesCharacters: 18000 });
  expect(parsed.projects.example.priorities).toEqual(['urgent', 'routine']);
  expect(parsed.projects.example.policy).toEqual({ ...parsed.policy, ciWaitMaxMs: 17 });
  expect(parsed.projects.other.policy).toEqual(parsed.policy);
  const source = startupContext(parsed, 'implementer', 'example');
  expect(JSON.parse(source).policy).toEqual({ ciWaitInitialMs: 7, ciWaitMaxMs: 17, decisionNotesCharacters: 18000 });
  expect(renderBriefing(source)).toContain('policy.ciWaitMaxMs: 17');
  expect(renderBriefing(startupContext(parsed, 'reviewer', 'example'))).toContain('policy.decisionNotesCharacters: 18000');
  expect(JSON.parse(startupContext(configuration(), 'implementer', 'example')).policy).toEqual({});
});

it('rejects unknown keys, invalid values and conflicting resolved policies at both levels', () => {
  const config = configuration();
  for (const policy of [{ typo: 1 }, { ciWaitInitialMs: 0 }, { capacityReuseMs: -1 }, { taskInputBytes: 1.5 },
    { capacityHistoryMs: Number.MAX_SAFE_INTEGER + 1 }, { taskReadyLabel: ' ' }, { taskWaitingLabel: 'x'.repeat(51) },
    { ciWaitInitialMs: 60001 }, { taskReadyLabel: 'waiting' }]) {
    expect(() => parseConfig({ ...config, policy })).toThrow();
    expect(() => parseConfig({ ...config, projects: { example: { ...config.projects.example, policy } } })).toThrow();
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
  const { policy: inherited, ...project } = config.projects.example;
  expect(inherited.taskReadyLabel).toBe('ready');
  for (const [first, second] of [['taskReadyLabel', 'taskWaitingLabel'], ['taskReadyLabel', 'taskBacklogLabel'], ['taskWaitingLabel', 'taskBacklogLabel']]) {
    const policy = { [first]: 'Ready', [second]: 'ready' };
    expect(() => parseConfig({ ...config, policy })).toThrow('Task labels must differ');
    expect(() => parseConfig({ ...config, policy: { [first]: 'Ready' }, projects: { example: { ...project, policy: { [second]: 'ready' } } } })).toThrow('Task labels must differ');
  }
});
