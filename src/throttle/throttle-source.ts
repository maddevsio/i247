import { storagePath } from '../platform/storage-path.js';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleConfig } from '../config/throttle-schema.js';

/** Existing collectors own credential identity; reuse only their one-way binding, never credentials. */
export function throttleSource(policy: ThrottleConfig, snapshot: CapacitySnapshot): string[] {
  if (snapshot.source === 'command') return ['external'];
  const cache = process.env.XDG_CACHE_HOME;
  const directory = join(storagePath(cache && isAbsolute(cache) ? cache : join(homedir(), '.cache')), 'capacity');
  return Object.keys(policy.providers).map(product => {
    if (snapshot.products.find(entry => entry.product === product)?.quota.reason === 'credential_changed') return product + ':changed';
    try {
      const { binding } = JSON.parse(readFileSync(join(directory, product + '.json'), 'utf8'));
      if (typeof binding === 'string' && /^[a-f0-9]{64}$/.test(binding)) return product + ':' + binding;
    } catch { /* Absent history cannot establish another credential's identity. */ }
    return product + ':unbound';
  });
}
