import * as ownerPrStatusFixture from '../fixtures/pr-status-fixture.js';
import { expect, it } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';

it('keeps all configured outcomes, unknown cycle/decisions, exact head and self-explanatory native statuses', () => {
  const result = ownerPrStatusFixture.status();
  expect(result.rows.map(r => r.id)).toEqual(ownerPrStatusFixture.example().outcomes.map(r => r.id));
  expect(result).toMatchObject({ head: ownerPrStatusFixture.candidateSha, cycle: 'unknown', readiness: expect.stringContaining('incomplete') });
  expect(result.rows[1]).toMatchObject({ status: '✅ passed — native CI at this SHA', sha: ownerPrStatusFixture.candidateSha });
  expect(result.rows[2].status).toContain('independent review missing');
  expect(result.rows[3].refs).toEqual([]);
  const markdown = ownerPrStatus.readinessMarkdown(result);
  expect(markdown).toContain('cycle unknown');
  expect(markdown).toContain('❔ unknown — independent decision required');
  expect(markdown).not.toMatch(/legend|<details|Статусы/i);
  expect(ownerPrStatusFixture.prState.writes).toEqual([]);
  const hostile = ownerPrStatusFixture.example();
  hostile.outcomes[0].meaning = '<script>|x\ny&z';
  expect(ownerPrStatus.readinessMarkdown(ownerPrStatusFixture.status(hostile))).toContain('&lt;script&gt;&#124;x y&amp;z');
});


it('fails closed on missing, foreign-SHA, running, failed or cancelled CI, selects newest named result', () => {
  const cases = [
    { checks: [], expected: '❔ unknown' },
    { checks: [ownerPrStatusFixture.check(1, 'unrelated')], expected: '❔ unknown' },
    { checks: [ownerPrStatusFixture.check(1, 'check', 'completed', 'success', ownerPrStatusFixture.previousSha)], expected: '❔ unknown' },
    { checks: [ownerPrStatusFixture.check(1, 'check', 'in_progress', null)], expected: '⏳ pending' },
    { checks: [ownerPrStatusFixture.check(1, 'check', 'completed', 'failure')], expected: '❌ failed' },
    { checks: [ownerPrStatusFixture.check(1, 'check', 'completed', 'cancelled')], expected: '❌ failed' },
    { checks: [ownerPrStatusFixture.check(1, 'check', 'completed', 'failure'), ownerPrStatusFixture.check(2)], expected: '✅ passed' },
  ];
  for (const item of cases) {
    ownerPrStatusFixture.prState.checks = item.checks;
    expect(ownerPrStatusFixture.status().rows[1].status).toContain(item.expected);
  }
  ownerPrStatusFixture.prState.checks = [{ ...ownerPrStatusFixture.check(), app: { slug: 'untrusted-provider' } }];
  expect(ownerPrStatusFixture.status().rows[1].status).toContain('unknown');
  const configured = ownerPrStatusFixture.example(); configured.requiredChecks.push('security');
  expect(ownerPrStatusFixture.status(configured).rows[1].status).toContain('unknown');
});


it('ignores author, foreign revision and comments, respects latest independent review without inventing cycle acceptance', () => {
  ownerPrStatusFixture.prState.reviews = [ownerPrStatusFixture.review(1, 'APPROVED', 'writer'), ownerPrStatusFixture.review(2, 'APPROVED', 'old', ownerPrStatusFixture.previousSha), ownerPrStatusFixture.review(3, 'COMMENTED')];
  expect(ownerPrStatusFixture.status().rows[2].status).toContain('missing');
  ownerPrStatusFixture.prState.reviews.push(ownerPrStatusFixture.review(4, 'CHANGES_REQUESTED'));
  expect(ownerPrStatusFixture.status().rows[2]).toMatchObject({ status: '⛔ blocked — reviewer requests changes', owner: 'reviewer' });
  ownerPrStatusFixture.prState.reviews.push(ownerPrStatusFixture.review(6, 'APPROVED'), ownerPrStatusFixture.review(5, 'CHANGES_REQUESTED'));
  expect(ownerPrStatusFixture.status().rows[2].status).toContain('cycle freshness unverified');
  const unordered = ownerPrObservation.observePr(ownerPrStatusFixture.example(), 16);
  unordered.reviews.reverse();
  expect(ownerPrStatus.prStatus(ownerPrStatusFixture.example(), unordered).rows[2].status).toContain('pending');
  ownerPrStatusFixture.prState.reviews.push(ownerPrStatusFixture.review(7, 'DISMISSED'));
  expect(ownerPrStatusFixture.status().rows[2].status).toContain('pending');
});
