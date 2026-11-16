import type { CapacitySnapshot } from './capacity-schema.js';
import type { ThrottleConfig, ThrottleLevel } from '../config/throttle-schema.js';
import { htmlTabs } from '../output/html-tabs.js';
import { htmlTable, htmlBars, htmlTime } from '../output/html.js';

function level(value: number | null, thresholds: ThrottleLevel[] = []) {
  if (value === null) return { tone: 'muted-foreground', label: 'unknown' };
  const crossed = thresholds.filter(rule => value < rule.belowPercent).at(-1);
  return crossed ? { tone: crossed.strategy === 'stop' ? 'destructive' : 'warning', label: crossed.id }
    : { tone: thresholds.length ? 'success' : 'muted-foreground', label: thresholds.length ? 'normal' : 'thresholds not configured' };
}

export function capacityHtml(snapshot: CapacitySnapshot, policy: ThrottleConfig | undefined, now: number, index?: number): string {
  const providers = snapshot.products.map(({ product, quota }) => {
    const rows = quota.pools.flatMap((pool, index) => pool.windows.map(window => {
      const status = level(window.remaining_percent, policy?.providers[product]?.windows.find(rule => rule.windowMinutes === window.window_minutes)?.thresholds);
      return `${htmlBars([{ label: `Pool ${index + 1} · ${window.window_minutes ?? 'unknown'} minutes`, value: window.remaining_percent,
        tone: status.tone, detail: `${window.remaining_percent ?? 'unknown'}% remaining · ${status.label} · ${window.state}` }])}<p>Resets ${htmlTime(window.resets_at, now)}</p>`;
    })).join('');
    const credits = quota.pools.map((pool, index) => `<p>Pool ${index + 1} credits: ${pool.credits?.unlimited === true ? 'unlimited' : pool.credits?.balance ?? (pool.credits?.has_credits === true ? 'available; balance unknown' : pool.credits?.has_credits === false ? 'none' : 'unknown')}</p>`).join('');
    return { title: product, content: `<section><h2>${product}</h2><p>${quota.status} · ${quota.freshness ?? 'freshness unknown'} · observed ${htmlTime(quota.observed_at, now)}</p>${rows || '<p>No quota windows observed.</p>'}<p>Banked resets: ${quota.resets?.available_count ?? 'unknown'}</p>${(quota.resets?.expires_at ?? []).map(at => `<p>Reset credit expires ${htmlTime(at, now)}</p>`).join('')}${credits}</section>` };
  });
  const buckets = ([['GitHub REST', snapshot.github, policy?.github.core], ['GitHub GraphQL', snapshot.githubGraphql, policy?.github.graphql]] as const).map(([label, bucket, rule]) => {
    const value = bucket && bucket.limit > 0 ? bucket.remaining / bucket.limit * 100 : null;
    const status = level(value, rule?.thresholds);
    return `${htmlBars([{ label, value, tone: status.tone, detail: bucket ? `${bucket.remaining}/${bucket.limit} remaining · ${status.label}` : 'not observed' }])}<p>Resets ${htmlTime(bucket?.resets_at ?? null, now)}</p>`;
  }).join('');
  return htmlTabs([{ title: 'Summary', content: `<p>${snapshot.status} · ${snapshot.freshness}</p>${htmlTable(['Provider', 'Quota', 'Banked resets'], snapshot.products.map(({ product, quota }) => [product, quota.status, quota.resets?.available_count ?? 'unknown']))}${providers.length ? '' : '<p>No provider quotas observed.</p>'}${buckets}` }, ...providers], index === undefined ? 'capacity' : `capacity-${index}`);
}
