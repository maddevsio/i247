import { expect, it } from 'vitest';
import { startupContext } from '../src/bootstrap.js';
import { configuration } from './fixture.js';

it('includes bounded PR disposition in the generated coordinator contract', () => {
  const context = JSON.parse(startupContext(configuration(), 'coordinator', 'sample'));
  const events: string = context.coordinationPolicy.events.join(' ');
  for (const obligation of ['recently merged or closed PRs', 'Full criteria, verified merge and scoped independent acceptance',
    'close with readback', 'Partial scope stays open', 'remaining criteria, owner and next action',
    'missing decision has a concrete owner and trigger', 'follow through on missing tools', 'Never infer full completion from merge']) {
    expect(events).toContain(obligation);
  }
});
