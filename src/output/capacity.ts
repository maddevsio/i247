import type { capacitySnapshot } from '../capacity.js';
import { text } from './text.js';
export function renderCapacity(status: Awaited<ReturnType<typeof capacitySnapshot>>): string {
  return text(`capacity ${status.status} · ${status.freshness}`, {
    reason: status.reason,
    products: status.products.map(p => ({ product: p.product, status: p.quota.status, reason: p.quota.reason,
      freshness: p.quota.freshness, age_seconds: p.quota.age_seconds, ordinary_usage_allowed: p.quota.ordinary_usage_allowed,
      pools: p.quota.pools })), detail: status.detail,
  }, 'Use advisory observations with configured role candidates; unknown capacity stays unknown. FORMAT=json for full facts.');
}
