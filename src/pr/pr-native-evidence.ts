import { ciSnapshot } from '../ci/ci.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';
export function nativeResult(source: string, config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {
  if (source === 'ci') return nativeCi(config, facts, verifiedCi);
  if (source === 'review') return nativeReview(facts);

  return { verdict: 'unknown' as const, status: '❔ unknown — independent decision required', owner: 'Assigned evidence owner', refs: [] as string[] };
}

function nativeCi(config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {

  if (verifiedCi) return verifiedNativeCi(config, facts, verifiedCi);

  if (config.delivery.freshness !== 'head-contains-base') return { verdict: 'unknown' as const, status: '❔ unknown — merge-result CI required', owner: 'GitHub Actions', refs: [] as string[] };
  const head = facts.pull.head.sha;
  const checks = config.requiredChecks.map(name => facts.checks.filter(c => c.name === name && c.head_sha === head && c.app.slug === 'github-actions').sort((a, b) => b.id - a.id)[0]);

  if (checks.some(c => c === undefined)) return { verdict: 'unknown' as const, status: '❔ unknown — required CI missing', owner: 'GitHub Actions', refs: [] as string[] };

  const known = checks.filter(c => c !== undefined);

  const refs = known.map(c => c.html_url);

  if (known.some(c => c.status !== 'completed')) return { verdict: 'pending' as const, status: '⏳ pending — CI running', owner: 'GitHub Actions', refs };

  if (known.some(c => c.conclusion !== 'success')) return { verdict: 'failed' as const, status: '❌ failed — CI did not pass', owner: 'GitHub Actions', refs };

  return { verdict: 'passed' as const, status: '✅ passed — native CI at this SHA', owner: 'GitHub Actions', refs };
}

function nativeReview(facts: PrObservation) {
  const head = facts.pull.head.sha;

  const latest = new Map<string, PrObservation['reviews'][number]>();

  for (const review of facts.reviews) {
    if (review.commit_id === head && review.user.login !== facts.pull.user.login && review.state !== 'COMMENTED') {
      const previous = latest.get(review.user.login);
      if (!previous || review.id > previous.id) latest.set(review.user.login, review);
    }
  }

  const reviews = [...latest.values()];

  if (reviews.length === 0) return { verdict: 'unknown' as const, status: '❔ unknown — independent review missing', owner: 'Independent reviewer', refs: [] as string[] };

  const refs = reviews.map(r => r.html_url);

  const owner = reviews.map(r => r.user.login).join(', ');

  if (reviews.some(r => r.state === 'CHANGES_REQUESTED')) return { verdict: 'blocked' as const, status: '⛔ blocked — reviewer requests changes', owner, refs };

  return { verdict: 'pending' as const, status: '⏳ pending — cycle freshness unverified', owner, refs };
}

function verifiedNativeCi(config: ReadinessConfig, facts: PrObservation, verifiedCi: ReturnType<typeof ciSnapshot>) {
  const head = facts.pull.head.sha;
  if (!currentCiIdentity(config, facts, verifiedCi)) return { verdict: 'unknown' as const, status: '❔ unknown — current merge-result CI required', owner: 'GitHub Actions', refs: [] as string[] };
  const carried = verifiedCi.cleanBase ? `; tested ${verifiedCi.cleanBase.sourceHead}; clean base ${verifiedCi.cleanBase.base}` : '';
  const verdicts = {
    success: 'passed', pending: 'pending', failure: 'failed', cancelled: 'blocked',
    'no-run': 'unknown', stale: 'unknown', unavailable: 'unknown',
  } as const;
  const verdict = verdicts[verifiedCi.status];
  const icons = { passed: '✅ passed', pending: '⏳ pending', failed: '❌ failed', blocked: '⛔ blocked', unknown: '❔ unknown' };
  return { verdict, status: `${icons[verdict]} — native CI, configured workflow: ${verifiedCi.status}${carried}${verifiedCi.identity === 'merge-result' ? `; merge-result; tested ${verifiedCi.tested_sha}; head ${head}; base ${verifiedCi.base_sha}` : ''}`, owner: 'GitHub Actions',
      refs: verifiedCi.run ? [verifiedCi.run.html_url, ...[...verifiedCi.jobs].sort((a, b) => a.id - b.id).map(job => job.html_url)] : [] };
}

function currentCiIdentity(config: ReadinessConfig, facts: PrObservation, ci: ReturnType<typeof ciSnapshot>) {
  return Boolean(ci.batch && ci.status === 'success' && ci.tested_sha && ci.batch.members.some(member => member.pr === facts.pull.number && member.head === facts.pull.head.sha)) || config.delivery.freshness === 'head-contains-base' || ci.identity === 'merge-result' && ci.pr === String(facts.pull.number)
    && ci.candidate_sha === facts.pull.head.sha && facts.pull.base !== undefined && ci.base_sha !== null;
}
