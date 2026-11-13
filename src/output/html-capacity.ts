import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { htmlBars, htmlFacts } from './html.js';

export function capacityHtml(snapshot: CapacitySnapshot): string {
  const providers = snapshot.products.flatMap(({ product, quota }) => quota.pools.flatMap((pool, index) => pool.windows.map(window => ({
    label: `${product} pool ${index + 1} · ${window.window_minutes ?? 'unknown'} minutes`, value: window.remaining_percent,
    detail: `${window.remaining_percent ?? 'unknown'}% remaining · ${window.state} · reset ${window.resets_at ?? 'unknown'} · ${quota.status} · ${quota.freshness}`,
  }))));
  const buckets = ([['GitHub REST', snapshot.github], ['GitHub GraphQL', snapshot.githubGraphql]] as const).map(([label, bucket]) => ({
    label, value: bucket && bucket.limit > 0 ? bucket.remaining / bucket.limit * 100 : null,
    detail: bucket ? `${bucket.remaining}/${bucket.limit} remaining · reset ${bucket.resets_at}` : 'unavailable',
  }));
  return `<section><h2>Quota snapshot</h2>${htmlBars([...providers, ...buckets])}${htmlFacts(snapshot)}</section>`;
}
