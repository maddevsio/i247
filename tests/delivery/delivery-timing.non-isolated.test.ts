import { expect, it } from 'vitest';
import { deliveryTiming } from '../../src/delivery/delivery-timing.js';
import { deliverySteps } from '../../src/delivery/delivery-step-log.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { configuration, candidateSha as head, nativeCiEvidence, previousSha } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('uses the fresh green observation when the merge candidate changes after readiness', () => {
  const temp = temporaryDirectory('delivery-timing-');
  try {
    const config = configuration();
    config.root = temp.path;
    const settings = readinessForIssue(config.githubReadiness!, 8);
    const merge = 'c'.repeat(40), base = 'd'.repeat(40), commit = 'e'.repeat(40);
    const first = { ...nativeCiEvidence(), base_sha: previousSha };
    const current = { ...first, tested_sha: merge, base_sha: base };
    const observedAt = '2026-11-16T10:00:00.000Z';
    const timing = deliveryTiming({ ...settings, root: temp.path }, 17, { ci: new Map([[head, first]]), briefs: new Map() });
    timing.observe(head);
    timing.start(head, { base, merge, ci: current, batch: undefined, observedAt });
    timing.confirm(commit, { pr: 17, head, expectedBase: base, actualParent: base, testedMerge: merge, mergeCommit: commit, status: 'matched', warning: null });
    const [start, green, merged] = deliverySteps(config);
    expect(green).toMatchObject({ at: observedAt, tested: merge, base, sha: head, attempt: start.attempt });
    expect(merged).toMatchObject({ mergeCommit: commit, ciApplicable: true, attempt: start.attempt });
  } finally { temp.remove(); }
});

it('does not write a relative journal when the delivery settings have no installation root', () => {
  const settings = readinessForIssue(configuration().githubReadiness!, 8);
  const evidence = nativeCiEvidence();
  const timing = deliveryTiming(settings, 17, { ci: new Map([[head, evidence]]), briefs: new Map() });
  expect(() => timing.start(head, { base: previousSha, merge: null, ci: null, batch: undefined, observedAt: evidence.observed_at })).not.toThrow();
});
