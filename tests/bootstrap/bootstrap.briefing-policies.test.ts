import { expect, it } from 'vitest';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/config-fixture.js';

it('renders every JSON policy in full on its own line for every configured role', () => {
  const config = configuration();
  for (const role of Object.keys(config.roles)) {
    const source = startupContext(config, role, 'example');
    const status = readStartupBriefing(source);
    const lines = renderBriefing(source).trim().split('\n');
    expect(status.policies.length).toBeGreaterThan(0);
    for (const policy of status.policies) {
      expect(lines.filter(line => line === `policies: ${policy}`)).toHaveLength(1);
    }
    if (role === 'coordinator') {
      expect(status.coordinationPolicy).not.toBeNull();
      for (const [key, value] of Object.entries(status.coordinationPolicy ?? {})) {
        for (const policy of Array.isArray(value) ? value : [value]) {
          expect(lines.filter(line => line === `coordinationPolicy.${key}: ${policy}`)).toHaveLength(1);
        }
      }
    } else {
      expect(status.coordinationPolicy).toBeNull();
      expect(lines.some(line => line.startsWith('coordinationPolicy.'))).toBe(false);
    }
  }
});
