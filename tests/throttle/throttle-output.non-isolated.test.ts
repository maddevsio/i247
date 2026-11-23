import { expect, it } from 'vitest';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { throttleLines } from '../../src/throttle/throttle-output.js';
import { throttleBucket, throttleNow, throttleReset } from '../fixtures/throttle-fixture.js';

it('renders common state with every cause, reset and provider visibility override', () => {
  expect(throttleLines(undefined)).toEqual([]);
  expect(throttleLines(evaluateThrottle([], [], throttleNow))).toEqual(['throttle: normal (not throttled)']);
  const bucket = throttleBucket(4);
  const lines = throttleLines(evaluateThrottle([bucket], [], throttleNow));
  expect(lines[0]).toBe('throttle: stop');
  expect(lines[1]).toContain('narrow (implementers <= 2)');
  expect(lines[3]).toContain(`stop, until ${throttleReset}`);
  bucket.visibilityOnly = true;
  bucket.reset = null;
  expect(throttleLines(evaluateThrottle([bucket], [], throttleNow))[3]).toContain('visibility-only: codex/300 4% < 5% (fresh), stop, until unknown; spendCredits=true, no provider throttle');
  bucket.fresh = false;
  const status = evaluateThrottle([bucket], [], throttleNow);
  status.reasons = [{ ...evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons[0], remaining: null }];
  expect(throttleLines(status)).toEqual(['throttle: normal (not throttled)', expect.stringContaining('unknown%'), 'throttle quota unknown: codex/300']);
});

it('shows the effective mode independently of unknown quotas and visibility-only crossed levels', () => {
  const normal = evaluateThrottle([], [], throttleNow);
  normal.unknown = ['codex/300'];
  expect(throttleLines(normal)).toEqual(['throttle: normal (not throttled)', 'throttle quota unknown: codex/300']);
  expect(throttleLines(evaluateThrottle([throttleBucket(19)], [], throttleNow))[0]).toBe('throttle: narrow');
  const visibility = evaluateThrottle([{ ...throttleBucket(4), visibilityOnly: true }], [], throttleNow);
  expect(throttleLines(visibility)[0]).toBe('throttle: normal (not throttled)');
});

it('shows the planned reset and coordinator action with known or unknown banked count', () => {
  const bucket = throttleBucket();
  bucket.remedy = { order: ['reset', 'narrow'], resets: 3, keep: 1, usable: true, credits: false };
  const status = evaluateThrottle([bucket], [], throttleNow);
  expect(throttleLines(status).join('\n')).toContain('reset planned; banked resets 3; authorized capacity.reset actor: capacity-reset --provider codex');
  delete status.reasons[0].bankedResets;
  expect(throttleLines(status).join('\n')).toContain('banked resets unknown');
});

it('reports the last persisted reset outcome without provider identities', () => {
  const status = evaluateThrottle([], [], throttleNow);
  status.resetOperations = [{ provider: 'claude', outcome: 'pending' }, { provider: 'codex', outcome: 'reset' }];
  expect(throttleLines(status)).toContain('reset operation: claude pending');
  expect(throttleLines(status)).toContain('reset operation: codex reset');
});

it('names selected remedies and explains skipped earlier remedies in text and JSON', () => {
  const bucket = throttleBucket();
  bucket.remedy = { order: ['credits', 'reset', 'narrow'], resets: 3, keep: 1, usable: true, credits: true };
  const evaluate = () => evaluateThrottle([bucket], [], throttleNow);
  expect(throttleLines(evaluate())).toContain('remedy: codex/300 selected credits; continue configured profile; no operator action');
  expect(throttleLines(evaluate()).join('\n')).not.toContain('spendCredits=true');
  bucket.remedy.credits = false;
  const reset = evaluate();
  expect(JSON.parse(JSON.stringify(reset))).toHaveProperty('reasons.0', expect.objectContaining({ selectedRemedy: 'reset', skippedRemedies: ['credits: no fresh available credits'] }));
  expect(throttleLines(reset)).toContain('remedy: codex/300 selected reset; skipped credits: no fresh available credits');
  bucket.remedy.usable = false;
  expect(throttleLines(evaluate())).toContain('remedy: codex/300 selected narrow; skipped credits: no fresh available credits; skipped reset: unavailable, reserved or window budget exhausted');
  delete reset.reasons[0].skippedRemedies;
  expect(throttleLines(reset)).toContain('remedy: codex/300 selected reset');
});
