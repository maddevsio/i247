import type { FactoryConfig } from '../../src/config/config.js';

/** Route-only workflow for fixtures with their own readiness and decision evidence. */
export function deliveryWorkflowFixture(): NonNullable<FactoryConfig['workflow']> {
  return {
    entry: { roles: ['coordinator'], method: 'Assign approved work' },
    initial: 'delivery',
    stages: {
      delivery: { owner: { roles: ['coordinator'] }, entry: [], output: 'Verified delivery', criteria: [], terminal: false,
        transitions: [{ to: 'done', when: 'Delivery verified' }] },
      done: { owner: { roles: ['coordinator'] }, entry: [], output: 'Delivery recorded', criteria: [], terminal: true, transitions: [] },
    },
  };
}
