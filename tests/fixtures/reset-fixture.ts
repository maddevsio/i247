import { consumeCapacityReset } from '../../src/capacity/capacity-reset.js';
import { configuration } from './fixture.js';
import { throttlePolicy } from './throttle-fixture.js';

export const resetCoordinator = { role: 'coordinator', sessionId: 'reset-worker' };
export function resetConfig(provider: 'codex' | 'claude' = 'codex') {
  const config = configuration();
  const policy = throttlePolicy();
  const settings = { ...policy.providers.codex!, onThreshold: ['reset', 'credits', 'narrow'] as ('reset' | 'credits' | 'narrow')[] };
  policy.providers = { [provider]: settings };
  config.projects.example.capacity.throttle = policy;
  return config;
}
export function consumeReset(provider: 'codex' | 'claude', retry = false) {
  return consumeCapacityReset(resetConfig(provider), resetCoordinator, 'example', provider, retry);
}
