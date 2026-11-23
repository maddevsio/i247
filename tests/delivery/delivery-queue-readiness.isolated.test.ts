import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { add, edit, queueState, root, run } from '../fixtures/delivery-queue-fixture.js';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';

it('skips behind-main and stale decisions with named owners without stalling', async () => {
  add(1); queueState.behind.add(1); expect((await run()).entries[0].next).toContain('worker: merge conflict; git fetch origin; git switch feature-1; git merge '); queueState.behind.clear();
  queueState.pulls.get(1)!.head.sha = 'c'.repeat(40);
  add(2);
  expect(await run()).toMatchObject({ skipped: 1, delivered: 1, entries: [
    { next: asymmetric.stringMatching(/--role reviewer --session reviewer.*--verdict approve/) },
    { status: 'delivered' },
  ] });
});

it('refuses drafts and closed unmerged PRs, then continues on the next candidate', async () => {
  add(1); add(2); add(3); queueState.pulls.get(1)!.draft = true; queueState.pulls.get(2)!.state = 'closed';
  expect(await run()).toMatchObject({ delivered: 1, skipped: 2 });
});

it('reports exact CI failure and unavailable guidance without dispatching', async () => {
  add(1);
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect((await run()).entries[0].next).toContain('i247 ci-dispatch');
  delete queueState.pulls.get(1)!.head.ref;
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'no-run', run: null });
  expect((await run()).entries[0].next).toContain('Unresolved CI observation');
  expect(queueState.merged).toEqual([]);
});

it('recovers uncertain merges without repeating the external merge', async () => {
  add(1); queueState.failure = 'merge'; expect((await run()).skipped).toBe(1); expect(queueState.merged).toEqual([1]);
  queueState.failure = ''; expect((await run()).delivered).toBe(1); expect(queueState.merged).toEqual([1]); expect((await run()).entries).toEqual([]);
});

it('reports uncertain observation and keeps later items moving', async () => {
  add(1); add(2); queueState.failure = root + '/pulls/1'; expect(await run()).toMatchObject({ delivered: 1, skipped: 1 });
});

it('refuses stale requirements even when old approvals remain published', async () => {
  add(1); queueState.issues.get(1)!.body += '\nChanged scope\n';
  expect((await run()).entries[0].next).toContain('Owner records evidence'); expect(queueState.merged).toEqual([]);
});


it.each([false, true])('retains earlier approvals after a new task-impl and resolves clean base carry-over %s', async carry => {
  add(1); add(2);
  const head = 'c'.repeat(40);
  queueState.pulls.get(1)!.head.sha = head;
  edit(1, state => {
    state.progress!.sha = head;
    state.requests[0].publication!.sha = head;
  });
  queueState.cleanBaseMerge = carry;
  vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => {
    const evidence = nativeCiEvidence();
    evidence.candidate_sha = request.sha!; evidence.tested_sha = request.sha!;
    evidence.run.head_sha = request.sha!; evidence.jobs[0].head_sha = request.sha!;
    return evidence;
  });
  const result = await run();
  expect(result.entries.map(entry => entry.issue)).toEqual([1, 2]);
  if (carry) {
    expect(result.delivered).toBe(2);
    expect(queueState.merged).toEqual([1, 2]);
    expect((await run()).entries).toEqual([]);
  } else {
    const next = result.entries[0].next;
    for (const [role, verdict] of [['reviewer', 'approve'], ['acceptor', 'accept']]) {
      expect(next).toContain(`${role}: re-check ${head}; i247 decide --role ${role} --session ${role} --issue 1 --pr 1 --verdict ${verdict} --notes decision.txt`);
    }
    expect(result).toMatchObject({ skipped: 1, delivered: 1 });
    expect(queueState.merged).toEqual([2]);
    expect((await run()).entries).toMatchObject([{ issue: 1, status: 'skipped' }]);
  }
});
