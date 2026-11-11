import { loadConfig } from '../src/config-file.js';
import type { FactoryConfig } from '../src/config.js';

export const actors = {
  coordinator: { role: 'coordinator', sessionId: 'director' },
  implementer: { role: 'implementer', sessionId: 'builder' },
  reviewer: { role: 'reviewer', sessionId: 'reviewer' },
  acceptor: { role: 'acceptor', sessionId: 'acceptor' },
  observer: { role: 'observer', sessionId: 'observer' },
};

export function configuration(): FactoryConfig {
  return loadConfig(new URL('../examples/factory.yaml', import.meta.url).pathname);
}

/** Shared exact-revision identities for native CI and PR observation tests. */
export const candidateSha = 'a'.repeat(40);
export const previousSha = 'b'.repeat(40);
