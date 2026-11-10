import type { ReadinessConfig, PrObservation } from './pr-observation.js';
import { github, observePr, verifyBodyWriter } from './pr-observation.js';

const start = '<!-- project-24-7:readiness:start -->';
const end = '<!-- project-24-7:readiness:end -->';
const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');

function nativeResult(source: string, config: ReadinessConfig, facts: PrObservation) {
  const head = facts.pull.head.sha;
  if (source === 'ci') {
    const checks = config.requiredChecks.map(name => facts.checks.filter(c => c.name === name && c.head_sha === head && c.app.slug === 'github-actions').sort((a, b) => b.id - a.id)[0]);
    if (checks.some(c => c === undefined)) return { status: '❔ unknown — required CI missing', owner: 'GitHub Actions', refs: [] as string[] };
    const known = checks.filter(c => c !== undefined);
    const refs = known.map(c => c.html_url);
    if (known.some(c => c.status !== 'completed')) return { status: '⏳ pending — CI running', owner: 'GitHub Actions', refs };
    if (known.some(c => c.conclusion !== 'success')) return { status: '❌ failed — CI did not pass', owner: 'GitHub Actions', refs };
    return { status: '✅ passed — native CI at this SHA', owner: 'GitHub Actions', refs };
  }
  if (source === 'review') {
    const latest = new Map<string, PrObservation['reviews'][number]>();
    for (const review of facts.reviews) {
      if (review.commit_id === head && review.user.login !== facts.pull.user.login && review.state !== 'COMMENTED') {
        const previous = latest.get(review.user.login);
        if (!previous || review.id > previous.id) latest.set(review.user.login, review);
      }
    }
    const reviews = [...latest.values()];
    if (reviews.length === 0) return { status: '❔ unknown — independent review missing', owner: 'Independent reviewer', refs: [] as string[] };
    const refs = reviews.map(r => r.html_url);
    const owner = reviews.map(r => r.user.login).join(', ');
    if (reviews.some(r => r.state === 'CHANGES_REQUESTED')) return { status: '⛔ blocked — reviewer requests changes', owner, refs };
    return { status: '⏳ pending — cycle freshness unverified', owner, refs };
  }
  return { status: '❔ unknown — independent decision required', owner: 'Assigned evidence owner', refs: [] as string[] };
}

/** Stable configured outcomes remain present; native facts do not imply overall acceptance. */
export function prStatus(config: ReadinessConfig, facts: PrObservation) {
  return { version: 1, kind: 'pr-readiness', repository: config.repository, pr: facts.pull.number,
    url: facts.pull.html_url, head: facts.pull.head.sha, cycle: 'unknown',
    readiness: '❔ unknown — lifecycle/cycle and independent acceptance not verified',
    rows: config.outcomes.map(row => ({ id: row.id, meaning: row.meaning,
      ...nativeResult(row.source, config, facts), sha: facts.pull.head.sha, cycle: 'unknown', next: row.next })) };
}

export function readinessMarkdown(status: ReturnType<typeof prStatus>): string {
  const header = [start, '## Readiness', '', `**${status.readiness}.** Candidate: \`${status.head}\`; work cycle: unknown.`, '',
    '| Criterion | Status | Evidence owner / SHA / cycle / references | Next action |', '| --- | --- | --- | --- |'];
  const rows = status.rows.map(row => `| ${cell(row.id)} — ${cell(row.meaning)} | ${cell(row.status)} | ${cell(row.owner)}; SHA \`${row.sha}\`; cycle ${row.cycle}; ${row.refs.map(ref => `[evidence](${ref})`).join(', ') || 'missing'} | ${cell(row.next)} |`);
  return [...header, ...rows, end].join('\n');
}

/** Preserve every byte outside the single complete managed section. */
export function replaceReadiness(body: string, section: string): string {
  const starts = body.split(start).length - 1;
  const ends = body.split(end).length - 1;
  if (starts === 0 && ends === 0) return `${body}${body.endsWith('\n') ? '\n' : '\n\n'}${section}\n`;
  if (starts !== 1 || ends !== 1 || body.indexOf(end) < body.indexOf(start)) throw new Error('Malformed or duplicate readiness markers; repair explicitly before retry');
  return body.slice(0, body.indexOf(start)) + section + body.slice(body.indexOf(end) + end.length);
}

/** Explicit sole-writer publication: observe, guard, mutate once, then exact readback. */
export function publishReadiness(config: ReadinessConfig, number: number) {
  verifyBodyWriter(config);
  const first = observePr(config, number);
  const section = readinessMarkdown(prStatus(config, first));
  const body = replaceReadiness(first.pull.body ?? '', section);
  const second = observePr(config, number);
  if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error('PR facts changed before publication; reconcile and explicitly retry');
  if (body === (first.pull.body ?? '')) return { changed: false, url: first.pull.html_url, head: first.pull.head.sha };
  github(`repos/${config.repository}/pulls/${number}`, { body });
  const readback = observePr(config, number);
  if (JSON.stringify(readback) !== JSON.stringify({ ...first, pull: { ...first.pull, body } })) throw new Error('Publication readback mismatch; outcome uncertain, inspect before explicit retry');
  return { changed: true, url: first.pull.html_url, head: first.pull.head.sha };
}
