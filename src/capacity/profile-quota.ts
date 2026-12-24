import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { CapacitySnapshot } from './schema.js';

/** T3 profile routing uses the exact provider instance ID as its selector. */
function profileQuota(snapshot: CapacitySnapshot, profile: { provider: string; model: string; options?: Record<string, unknown> }, localOrca = false) {
  if (snapshot.source !== 'ade') return snapshot.products.find(row => row.product === profile.provider);
  const matches = snapshot.products.filter(row => snapshot.ade === 't3' ? row.scope?.account === profile.provider
    : localOrca && snapshot.ade === 'orca' && !Object.keys(profile.options ?? {}).length && row.product === profile.provider
      && row.scope?.host === 'local' && row.scope.selected_for_launch === true);
  if (matches.length !== 1) return undefined;
  const [row] = matches;
  const pools = row.quota.pools.map(pool => ({
    ...pool, windows: pool.windows.filter(window => appliesToModel(row, window, profile.model)),
  }));
  return { ...row, quota: { ...row.quota, pools } };
}

type Product = CapacitySnapshot['products'][number];
type Window = Product['quota']['pools'][number]['windows'][number];

function appliesToModel(row: Product, window: Window, model: string) {
  if (window.model_ids) return window.model_ids.includes(model);
  if (row.product !== 'antigravity') return true;
  if (!window.group) return row.quota.source !== 'orca.account_list';
  const group = window.group.toLowerCase();
  if (group === 'gemini') return /^gemini(?:[-/]|$)/i.test(model);
  if (group === 'claude/gpt') return /^(?:claude|gpt)(?:[-/]|$)/i.test(model);
  return false;
}

export function adeQuotaBinding(snapshot: CapacitySnapshot, row: Product) {
  const applicability = row.quota.pools.flatMap(pool => pool.windows
    .map(({ label, group, model_ids }) => JSON.stringify([label, group, model_ids?.toSorted()]))).toSorted();
  return 'ade:' + createHash('sha256').update(JSON.stringify([snapshot.ade, row.scope, applicability])).digest('hex');
}

export function roleProfileQuota(config: FactoryConfig, role: string, snapshot: CapacitySnapshot,
  profile: { provider: string; model: string; options?: Record<string, unknown> }) {
  if (snapshot.source === 'ade') {
    const bound = resolveBinding(config, role);
    if (bound.session && (bound.session.backend !== snapshot.ade || bound.session.backend === 'orca')) return;
  }
  return profileQuota(snapshot, profile, nativeOrcaParent(config, role, snapshot));
}

function nativeOrcaParent(config: FactoryConfig, role: string, snapshot: CapacitySnapshot | undefined) {
  const placement = config.topology.actors[role];
  if (snapshot?.ade !== 'orca' || !snapshot.caller_session || placement?.placement !== 'delegate' || !placement.parent) return false;
  const parent = resolveBinding(config, placement.parent).session;
  return parent?.backend === 'orca' && parent.surface === 'chat' && parent.sessionId === snapshot.caller_session;
}
