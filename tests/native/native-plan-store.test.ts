import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { saveNativePlan, loadNativePlan } from '../../src/native/native-plan-store.js';
import { nativePlanSchema } from '../../src/native/native-plan.js';
import { nativePlanFixture } from '../fixtures/native-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('pins immutable native plans, preserves identical retries and rejects tampered content or invalid paths', () => {
  const temp = temporaryDirectory('native-store-');
  try {
    const path = `${temp.path}/nested/plan.json`;
    const plan = nativePlanFixture();
    const digest = saveNativePlan(path, plan, nativePlanSchema);
    const bytes = readFileSync(path, 'utf8');
    expect(loadNativePlan(path, digest, nativePlanSchema)).toEqual(plan);
    expect(() => loadNativePlan(path, 'other', nativePlanSchema)).toThrow('digest mismatch');
    expect(saveNativePlan(path, plan, nativePlanSchema)).toBe(digest);
    expect(readFileSync(path, 'utf8')).toBe(bytes);
    writeFileSync(path, JSON.stringify({ manifest: { ...plan, configDigest: 'changed' }, digest }));
    expect(() => loadNativePlan(path, digest, nativePlanSchema)).toThrow('digest mismatch');
    expect(() => saveNativePlan(path + '\0invalid', plan, nativePlanSchema)).toThrow();
  } finally { temp.remove(); }
});

it.each([
  { kind: 'parent', issue: 'issue-1', from: 'issue-2', to: 'issue-3' },
  { kind: 'dependency', issue: 'issue-1', from: null, to: null },
  { kind: 'priority', issue: 'issue-1', from: null, to: 'high' },
])('rejects invalid native transitions before persistence: %j', operation => {
  expect(() => nativePlanSchema.parse({ ...nativePlanFixture(), operations: [operation] })).toThrow('Invalid native operation');
});
