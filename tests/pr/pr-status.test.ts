import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import * as ownerPrStatusFixture from '../fixtures/pr-status-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';

{
  it('keeps all configured outcomes, unknown cycle/decisions, exact head and self-explanatory native statuses', () => {
    const result = ownerPrStatusFixture.status();
    expect(result.rows.map(r => r.id)).toEqual(ownerPrStatusFixture.example().outcomes.map(r => r.id));
    expect(result).toMatchObject({ head: ownerPrStatusFixture.candidateSha, cycle: 'unknown', readiness: asymmetric.stringContaining('incomplete') });
    expect(result.rows[1]).toMatchObject({ status: '✅ passed — native CI at this SHA', sha: ownerPrStatusFixture.candidateSha });
    expect(result.rows[2].status).toContain('independent review missing');
    expect(result.rows[3].refs).toEqual([]);
    const markdown = ownerPrStatus.readinessMarkdown(result);
    expect(markdown.match(/^## /gm)).toHaveLength(4);
    expect(markdown).toContain('- [ ] Product acceptance passed');
    expect(markdown).not.toMatch(/legend|<details|Статусы/i);
    expect(ownerPrStatusFixture.prState.writes).toEqual([]);
    const hostile = ownerPrStatusFixture.example();
    hostile.outcomes[0].meaning = '<script>|x\ny&z';
    expect(ownerPrStatus.readinessMarkdown(ownerPrStatusFixture.status(hostile))).not.toContain('<script>');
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
}

{
  it('preserves prose through update/readback and makes identical retries read-only, including empty bodies', () => {
    const original = ownerPrStatusFixture.prState.current.body!;
    expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toMatchObject({ changed: true, head: ownerPrStatusFixture.candidateSha });
    expect(ownerPrStatusFixture.prState.current.body).toContain('Human introduction.\n\nClosing notes.');
    expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16).changed).toBe(false);
    expect(ownerPrStatusFixture.prState.writes).toHaveLength(1);
    ownerPrStatusFixture.prState.current.body = null;
    expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16).changed).toBe(true);
    const section = ownerPrStatus.readinessMarkdown(ownerPrStatusFixture.status());
    expect(ownerPrStatus.replaceReadiness('legacy body', section)).toBe(section);
    const start = '<!-- project-24-7:readiness:start -->';
    const end = '<!-- project-24-7:readiness:end -->';
    for (const malformed of [start, end, start + end + start + end, end + start]) {
      expect(() => ownerPrStatus.replaceReadiness(malformed, section)).toThrow('markers');
    }
    expect(ownerPrStatus.replaceReadiness(start + end, section)).toBe(section);
    expect(ownerPrStatus.replaceReadiness('## Readiness\nLegacy managed table', section)).toBe(section);
    expect(ownerPrStatus.replaceReadiness(original, section)).toBe(section);
  });

  it('guards sole account writer and changed preflight facts before any write', () => {
    const config = ownerPrStatusFixture.example(); config.bodyWriter = 'someone-else';
    expect(() => ownerPrObservation.verifyBodyWriter(config)).toThrow('sole body writer');
    expect(ownerPrStatusFixture.prState.writes).toHaveLength(0);
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    let pulls = 0;
    vi.mocked(execFileSync).mockImplementation((...args) => {
      if (args[1]![1].endsWith('/pulls/16') && !args[1]!.includes('PATCH') && ++pulls === 2) ownerPrStatusFixture.prState.current.body = 'Concurrent human edit';
      return implementation(...args);
    });
    expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('Publication readback mismatch');
    expect(ownerPrStatusFixture.prState.writes).toHaveLength(1);
  });

  it('does not silently retry uncertain writes or readback mismatch', () => {
    const implementation = vi.mocked(execFileSync).getMockImplementation()!;
    vi.mocked(execFileSync).mockImplementation((...args) => {
      const value = implementation(...args);
      if (args[1]!.includes('PATCH')) ownerPrStatusFixture.prState.current.head.sha = ownerPrStatusFixture.previousSha;
      return value;
    });
    expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('outcome uncertain');
    expect(ownerPrStatusFixture.prState.writes).toHaveLength(1);
    ownerPrStatusFixture.install(); ownerPrStatusFixture.prState.current = ownerPrStatusFixture.pull();
    vi.mocked(execFileSync).mockImplementation((...args) => {
      const value = implementation(...args);
      if (args[1]!.includes('PATCH')) ownerPrStatusFixture.prState.current.body = 'Concurrent edit after write';
      return value;
    });
    expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('readback mismatch');
    expect(ownerPrStatusFixture.prState.writes).toHaveLength(2);
    vi.mocked(execFileSync).mockImplementation(() => { throw new Error('API unavailable; explicitly retry after reconciliation'); });
    expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('API unavailable');
    expect(ownerPrStatusFixture.prState.writes).toHaveLength(2);
  });
}

{
  it('prioritizes live default-base instructions and keeps absent ancestry unknown', () => {
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((...args) => String(args[1]![1]).includes('/compare/') ? JSON.stringify({ behind_by: 2 }) : original(...args));
  expect(ownerPrStatusFixture.status()).toMatchObject({ wait: 'behind main — Implementer', next: 'merge origin/main and resolve conflicts; rerun CI, task-impl' });
  ownerPrStatusFixture.prState.current.base.ref = 'release';
  expect(ownerPrStatusFixture.status().next).toBe('merge origin/release and resolve conflicts; rerun CI, task-impl');
  delete (ownerPrStatusFixture.prState.current as { base?: unknown }).base;
  expect(ownerPrStatusFixture.status().wait).toContain('Base ancestry unknown');
  ownerPrStatusFixture.prState.current.state = 'closed';
  expect(ownerPrStatusFixture.status().wait).not.toContain('Base ancestry unknown');
  });

  it.each([
  [false, 'clean', '⚠ conflicts with main'],
  [true, 'dirty', '⚠ conflicts with main'],
  [true, 'behind', 'behind main'],
  [null, 'unknown', 'mergeability unknown'],
  [true, 'unknown', 'mergeability unknown'],
  ] as const)('projects native PR integration %s/%s without granting readiness', (mergeable, mergeable_state, message) => {
  Object.assign(ownerPrStatusFixture.prState.current, { mergeable, mergeable_state });
  const result = ownerPrStatusFixture.status();
  expect(result.wait).toContain(message);
  expect(result.blockers[0].criterion).toContain(message);
  expect(ownerPrStatus.readinessMarkdown(result)).toContain('## Final acceptance');
  });

  it('defaults clean behind candidates to merge-result freshness while preserving conflict ownership', async () => {
    const { prIntegration } = await import('../../src/pr/pr-integration.js');
    const pull = { mergeable: true, mergeable_state: 'behind' };
    expect(prIntegration(pull, 2)).toBeNull();
    expect(prIntegration({ ...pull, mergeable: false }, 2)).toMatchObject({ owner: 'Implementer', criterion: '⚠ conflicts with main' });
  });
}

it('renders final checkboxes and run references from resolved facts', () => {
  const status = ownerPrStatusFixture.status();
  status.finalChecks = [
    { source: 'ci', passed: true, refs: ['https://github.com/org/repo/actions/runs/1'] },
    { source: 'review', passed: true, refs: [] },
    { source: 'decision', passed: true, refs: [] },
  ];
  expect(ownerPrStatus.readinessMarkdown(status).match(/- \[x\]/g)).toHaveLength(3);
  for (const row of status.finalChecks) row.passed = false;
  expect(ownerPrStatus.readinessMarkdown(status).match(/- \[ \]/g)).toHaveLength(3);
});

it.each(['## Supervisor cleanup', ' ## Cleanup', '  ## Cleanup', '   ## Cleanup', 'Cleanup\n---', 'Cleanup\n==='])(
  'refuses an extra implementer section %s without overwriting its operator commands', heading => {
  ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16);
  const original = ownerPrStatusFixture.prState.current.body!;
  const extra = `\n${heading}\n\ngh label delete obsolete\n`;
  ownerPrStatusFixture.prState.current.body = original + extra;
  const writes = ownerPrStatusFixture.prState.writes.length;
  expect(() => ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16)).toThrow('move it to Notes or an issue comment');
  expect(ownerPrStatus.prCheck(ownerPrStatusFixture.example(), 16)).toMatchObject({ published: false,
    blockers: [{ next: asymmetric.stringContaining('move it to Notes or an issue comment') }] });
  expect(ownerPrStatusFixture.prState.current.body).toBe(original + extra);
  expect(ownerPrStatusFixture.prState.writes).toHaveLength(writes);
  ownerPrStatusFixture.prState.current.body = original;
  expect(ownerPrStatus.publishReadiness(ownerPrStatusFixture.example(), 16).changed).toBe(false);
});

it('publishes only configured decision checkboxes for the shipped bootstrap', () => {
  const bootstrap = readTrackedConfig('i247.bootstrap.yaml');
  const contract = ownerPrObservation.readinessForIssue(bootstrap.githubReadiness!, 8);
  const facts = ownerPrObservation.observePr(ownerPrStatusFixture.example(), 16);
  const status = ownerPrStatus.prStatus(contract, facts);
  const markdown = ownerPrStatus.readinessMarkdown(status);
  expect(markdown).toContain('Full CI green on exact head');
  expect(markdown).toContain('Independent review passed');
  expect(markdown).not.toContain('Product acceptance passed');
  expect(status.rows.filter(row => row.requiredForDelivery).map(row => row.id)).toEqual(['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW']);
});
