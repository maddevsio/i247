import { expect, it } from 'vitest';
import { compareField, compareSettings, encodeSettings, resolveProfile } from '../../src/ade/profile.js';

const target = { ade: 't3', environment: 'E1', role: 'supervisor', placement: 'standalone' } as const;
const auth = { field: 'auth', verdict: 'verified', source: 'inventory' } as const;
const a = { ade: target.ade, environment: target.environment, instanceId: 'acct-A', driver: 'claudeAgent', aliases: ['claude'], auth };
const b = { ...a, instanceId: 'acct-B' };
const signedOut = { ...a, auth: { ...auth, verdict: 'mismatch' as const, next: 'Sign in to acct-A.' } };

it.each([
  { instances: [a, { ...b, environment: 'E2' }], verdict: 'verified' },
  { instances: [b, a], verdict: 'ambiguous', candidates: ['acct-A', 'acct-B'] },
  { instances: [], verdict: 'missing', candidates: [] },
  { instances: [], complete: false, verdict: 'unknown', candidates: [] },
  { instances: [a], complete: false, verdict: 'unknown', candidates: ['acct-A'] },
  { instances: [b], pinned: a.instanceId, verdict: 'mismatch', candidates: ['acct-B'] },
  { instances: [b], pinned: a.instanceId, complete: false, verdict: 'unknown', candidates: ['acct-B'] },
  { instances: [a, signedOut], verdict: 'unknown', candidates: ['acct-A'] },
])('resolves only scoped and evidenced aliases (%j)', ({ instances, complete = true, pinned, verdict, candidates }) => {
  const result = resolveProfile({ ...target, pinned }, 'claude', { instances, complete });
  expect(result.verdict).toBe(verdict);
  if (result.verdict === 'verified') {
    expect(result.account).toEqual({ ade: 't3', environment: 'E1', instanceId: 'acct-A', driver: 'claudeAgent' });
    expect(result.auth).toEqual(auth);
  } else {
    expect(result.candidates).toEqual(candidates);
    expect(result.next).toBeTruthy();
  }
});

it('keeps an exact signed-out instance before aliases even in a partial inventory', () => {
  const account = { ...signedOut, quotaProduct: 'Claude' };
  const result = resolveProfile({ ...target, pinned: a.instanceId }, a.instanceId,
    { instances: [account, account, { ...b, aliases: [a.instanceId] }], complete: false });
  expect(result).toMatchObject({ verdict: 'verified', account: { instanceId: a.instanceId, quotaProduct: 'Claude' }, auth: signedOut.auth });
});

const model = 'claude-opus-5-6';
const selected = { selector: 'claude', model, effort: 'medium' };
const capabilities = { effort: { id: 'effort', values: ['low', 'medium'] }, rawOptions: true };
const source = 'E1 projection';

it.each([
  [[{ id: 'effort', value: 'low' }], 'mismatch'],
  [undefined, 'unknown'],
  [[], 'unknown'],
  [[{ id: 'effort', value: 'low' }, { id: 'effort', value: 'medium' }], 'unknown'],
  [[{ id: 'effort', value: 'medium' }, { id: 'effort', value: 'medium' }], 'verified'],
] as const)('compares only the requested effective values (%j)', (observed, verdict) => {
  const [field] = compareSettings(encodeSettings(selected, capabilities, source), observed, source);
  expect(field).toMatchObject({ field: 'effort', verdict, source });
  if (verdict !== 'verified') expect(field.next).toBeTruthy();
});

it('round-trips compatible options and deduplicates equivalent declarations', () => {
  const input = encodeSettings({ ...selected, options: { feature: false, effort: 'medium' } }, capabilities, source);
  expect(input).toEqual({ settings: [{ id: 'feature', value: false }, { id: 'effort', value: 'medium' }], problems: [] });
  expect(compareSettings(input, [...input.settings, { id: 'unrequested', value: true }], source).map(item => item.verdict))
    .toEqual(['verified', 'verified']);
  expect(compareSettings(encodeSettings({ selector: 'claude', model }, capabilities, source), input.settings, source)).toEqual([]);
});

it('rejects unsupported settings and contradictory declarations before encoding', () => {
  const unsupported = encodeSettings({ ...selected, effort: 'high', options: { unknown: true, toggle: 'invalid', flag: false } },
    { ...capabilities, rawOptions: false, options: { toggle: [true], flag: [false] } }, source);
  expect(unsupported.settings).toEqual([{ id: 'flag', value: false }]);
  expect(compareSettings(unsupported, unsupported.settings, source).map(field => [field.field, field.verdict]))
    .toEqual([['unknown', 'unsupported'], ['toggle', 'unsupported'], ['effort', 'unsupported'], ['flag', 'verified']]);
  expect(encodeSettings(selected, { rawOptions: true }, source).problems[0]).toMatchObject({ field: 'effort', verdict: 'unsupported' });
  expect(encodeSettings({ ...selected, options: { effort: 'low' } }, capabilities, source).problems[0])
    .toMatchObject({ field: 'effort', verdict: 'mismatch' });
});

it('keeps verified placement separate from an absent effective model', () => {
  expect(compareField('placement', 'parent', 'parent', source).verdict).toBe('verified');
  expect(compareField('model', model, undefined, source)).toMatchObject({ field: 'model', verdict: 'unknown', source });
});

it('applies mapped effort values to raw declarations while preserving other raw options', () => {
  const invalid = encodeSettings({ selector: 'claude', model, options: { effort: 'invalid', feature: false } }, capabilities, source);
  expect(invalid.settings).toEqual([{ id: 'feature', value: false }]);
  expect(invalid.problems).toMatchObject([{ field: 'effort', verdict: 'unsupported', source }]);
  const supported = encodeSettings({ selector: 'claude', model, options: { effort: 'medium' } }, capabilities, source);
  expect(supported).toEqual({ settings: [{ id: 'effort', value: 'medium' }], problems: [] });
  expect(encodeSettings({ selector: 'claude', model, options: { effort: 'medium' } },
    { rawOptions: true, effort: { id: 'effort' } }, source)).toEqual(supported);
});
