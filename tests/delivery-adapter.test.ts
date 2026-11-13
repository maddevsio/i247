import { expect, it, vi } from 'vitest';
import { deliverCandidate } from '../src/delivery.js';
import type { DeliveryForge } from '../src/delivery-forge.js';
import { configuration, candidateSha } from './fixture.js';
import { readinessForIssue } from '../src/pr-observation.js';

function fixture() {
  const calls: string[] = [];
  const pull = { merged: false, head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'example/repo' } }, base: { ref: 'main' } };
  let closed = false;
  const forge: DeliveryForge = {
    readiness: () => { calls.push('readiness'); return { ...pull }; },
    compareBase: () => { calls.push('compare'); return { ref: 'main', behind: 0 }; },
    merge: sha => { expect(sha).toBe(candidateSha); calls.push('merge'); pull.merged = true; },
    pull: () => { calls.push('readback'); return pull; },
    references: (base, head) => { expect([base, head]).toEqual(['main', candidateSha]); calls.push('references'); },
    cleanup: head => { expect(head).toEqual(pull.head); calls.push('cleanup'); return 'deleted'; },
    issue: () => { calls.push('issue'); return { state: closed ? 'closed' : 'open', body: 'closed body' }; },
    close: () => { calls.push('close'); closed = true; },
    record: (sha, body) => { expect([sha, body]).toEqual([candidateSha, 'closed body']); calls.push('record'); },
    labels: () => { calls.push('labels'); return null; },
    dependents: () => { calls.push('dependents'); return { promoted: [9], deferred: [], discoveryError: null }; },
  };
  const settings = readinessForIssue(configuration().projects.example.githubReadiness!, 8);
  return { forge, calls, pull, run: () => deliverCandidate(settings, 17, undefined, forge) };
}

it('delivers through a test forge with guarded ordering and retry observations', () => {
  const f = fixture();
  expect(f.run()).toMatchObject({ head: candidateSha, merged: true, closed: true, promoted: [9] });
  expect(f.calls).toEqual(['readiness', 'compare', 'merge', 'readback', 'references', 'cleanup', 'issue', 'close', 'issue', 'record', 'labels', 'dependents']);
  f.calls.length = 0;
  f.run();
  expect(f.calls).toEqual(['readiness', 'readback', 'references', 'cleanup', 'issue', 'issue', 'record', 'labels', 'dependents']);
});

it('refuses a newly behind base before merge', () => {
  const f = fixture();
  f.forge.compareBase = () => ({ ref: 'main', behind: 1 });
  expect(f.run).toThrow('Delivery blocked: behind main');
  expect(f.calls).toEqual(['readiness']);
});

it.each(['unmerged', 'changed', 'closure'])('stops at failed %s readback', mode => {
  const f = fixture();
  if (mode === 'closure') f.forge.close = vi.fn();
  else f.forge.pull = () => ({ ...f.pull, merged: mode !== 'unmerged', head: { ...f.pull.head, sha: 'b'.repeat(40) } });
  expect(f.run).toThrow(mode === 'closure' ? 'Issue closure readback failed' : 'Merge readback failed');
  expect(f.calls).not.toContain('record');
});

it('leaves merged delivery open after reference failure and retries the reference step', () => {
  const f = fixture();
  f.forge.references = vi.fn().mockImplementationOnce(() => { throw new Error('retry deliver'); });
  expect(f.run).toThrow('retry deliver');
  expect(f.pull.merged).toBe(true);
  expect(f.calls).not.toContain('close');
  expect(f.run()).toMatchObject({ merged: true, closed: true });
  expect(f.forge.references).toHaveBeenCalledTimes(2);
});
