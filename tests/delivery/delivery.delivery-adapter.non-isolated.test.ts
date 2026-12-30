import { githubDelivery } from '../../src/delivery/github-delivery.js';
import * as transport from '../../src/github/process.js';
import { expect, it, vi } from 'vitest';
import { deliverCandidate } from '../../src/delivery/delivery.js';
import type { DeliveryForge } from '../../src/delivery/forge.js';
import { configuration, candidateSha } from '../fixtures/fixture.js';
import { readinessForIssue } from '../../src/pr/observation.js';

function fixture() {
  const calls: string[] = [];
  const pull = { merged: false, head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'example/repo' } }, base: { ref: 'main' } };
  let closed = false;
  const forge: DeliveryForge = {
    readiness: () => { calls.push('readiness'); return { ...pull }; },
    freshness: () => { calls.push('compare'); },
    merge: sha => { expect(sha).toBe(candidateSha); calls.push('merge'); pull.merged = true; },
    pull: () => { calls.push('readback'); return pull; },
    verification: () => ({ pr: 17, head: candidateSha, expectedBase: null, testedMerge: null, mergeCommit: null, actualParent: null, status: 'unknown', warning: 'WARNING: verification unknown; full main-push CI runs' }),
    cleanup: head => { expect(head).toEqual(pull.head); calls.push('cleanup'); return 'deleted'; },
    issue: () => { calls.push('issue'); return { state: closed ? 'closed' : 'open', body: 'closed body' }; },
    close: () => { calls.push('close'); closed = true; },
    record: (sha, body) => { expect([sha, body]).toEqual([candidateSha, 'closed body']); calls.push('record'); },
    labels: () => { calls.push('labels'); return null; },
    dependents: () => { calls.push('dependents'); return { promoted: [9], deferred: [], discoveryError: null }; },
  };
  const settings = readinessForIssue(configuration().githubReadiness!, 8);
  return { forge, calls, pull, run: () => deliverCandidate(settings, 17, undefined, forge) };
}

it('delivers after lost merge and close responses and observes rather than writing on retry', () => {
  const f = fixture();
  const { merge, close } = f.forge;
  const lost = () => { throw new Error('response lost'); };
  f.forge.merge = (head, base) => { merge(head, base); lost(); };
  f.forge.close = () => { close(); lost(); };
  expect(f.run()).toMatchObject({ head: candidateSha, merged: true, closed: true, promoted: [9] });
  expect(f.calls).toEqual(['readiness', 'compare', 'merge', 'readback', 'issue', 'close', 'issue', 'record', 'labels', 'cleanup', 'dependents']);
  f.calls.length = 0;
  f.forge.cleanup = () => { f.calls.push('cleanup'); throw new Error('ref moved'); };
  expect(f.run().branchCleanup).toContain('cleanup unconfirmed: Error: ref moved');
  expect(f.calls).toEqual(['readiness', 'readback', 'issue', 'issue', 'record', 'labels', 'cleanup', 'dependents']);
});

it('refuses a newly behind base before merge', () => {
  const f = fixture();
  f.forge.freshness = () => { throw new Error('Delivery blocked: behind main'); };
  expect(f.run).toThrow('Delivery blocked: behind main');
  expect(f.calls).toEqual(['readiness']);
});

it.each(['unmerged', 'changed', 'base', 'closure', 'lost'])('stops at failed %s readback', mode => {
  const f = fixture();
  if (mode === 'closure') f.forge.close = vi.fn();
  else if (mode === 'lost') f.forge.merge = () => { throw new Error('response lost'); };
  else f.forge.pull = () => ({
    ...f.pull,
    merged: mode !== 'unmerged',
    head: { ...f.pull.head, sha: mode === 'changed' ? 'b'.repeat(40) : candidateSha },
    base: { ref: mode === 'base' ? 'retargeted' : 'main' },
  });
  const messages: Record<string, string> = { closure: 'Issue closure readback failed', lost: 'response lost' };
  expect(f.run).toThrow(messages[mode] ?? 'Merge readback failed');
  expect(f.calls).not.toContain('record');
});

it.each(['reopened', 'unverified'])('handles %s issue state during post-delivery label cleanup', mode => {
  const project = configuration();
  const settings = readinessForIssue({ ...project.githubReadiness!, policy: project.policy }, 8);
  const issue = { state: mode === 'reopened' ? 'open' : 'closed', body: '', labels: [{ name: 'ready' }, { name: 'customer' }] };
  const github = vi.spyOn(transport, 'githubExec').mockReturnValue(JSON.stringify(issue));
  try {
    const forge = githubDelivery(settings, 17, { ci: new Map(), briefs: new Map(), scopedDelivery: true });
    expect(forge.labels('main')).toEqual(mode === 'reopened' ? null : {
      target: 'issue', message: 'Delivered issue label removal could not be verified',
    });
    const deletions = github.mock.calls.filter(([, args]) => args.includes('DELETE'));
    expect(deletions.map(([, args]) => args[1])).toEqual(mode === 'reopened' ? [] : ['repos/maddevsio/i247/issues/8/labels/ready']);
  } finally {
    github.mockRestore();
  }
});
