import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import * as bootstrapOwner from '../../src/bootstrap/bootstrap.js';
import * as configOwner from '../../src/config/config-file.js';
import { targetConfigs, handoffTransport } from '../fixtures/bootstrap-fixture.js';

it('routes generated status and delivery handoffs to each selected repository', () => {
  const transport = handoffTransport();
  try {
    for (const project of ['alpha', 'beta']) {
      const bootstrap = JSON.parse(bootstrapOwner.startupContext(configOwner.loadConfig(targetConfigs[project]), 'implementer', project, targetConfigs[project]));
      for (const handoff of [bootstrap.prReadiness.start, bootstrap.prReadiness.check]) {
        transport.reset();
        const command = handoff.replace(/^'[^']+' /, `'${process.cwd()}/bin/i247' --format json `).replace('--issue N', '--issue 8').replace('--pr N', '--pr 17')
          .replace('--sha <full-head-sha>', `--sha ${'a'.repeat(40)}`);
        expect(() => execFileSync('sh', ['-c', command], { env: transport.env, stdio: 'pipe', timeout: 30000 })).toThrow();
        expect(transport.calls()).toContain(`repos/example/${project}/`);
        expect(transport.calls()).not.toContain(`repos/example/${project === 'alpha' ? 'beta' : 'alpha'}/`);
      }
    }
  } finally { transport.remove(); }
}, 60000);
