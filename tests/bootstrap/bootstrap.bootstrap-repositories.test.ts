import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { runCli } from '../../src/cli/cli.js';
import { shellCommands } from '../../src/documentation/shell.js';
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


it('replays an explicit Alpha briefing generated in Alpha without using Beta discovery', () => {
  const original = process.cwd();
  const binary = resolve('bin/i247');
  const base = resolve(dirname(targetConfigs.alpha), '..');
  const alpha = join(base, 'alpha');
  const beta = join(base, 'beta');
  const selected = join(alpha, 'i247.yaml');
  mkdirSync(alpha); mkdirSync(beta);
  copyFileSync(targetConfigs.alpha, selected);
  copyFileSync(targetConfigs.beta, join(beta, 'i247.yaml'));
  const request = join(alpha, 'request.json');
  writeFileSync(request, JSON.stringify({ config: 'i247.yaml', issue: '8', section: 'nextCommand' }));
  const transport = handoffTransport();
  try {
    for (const selectors of [
      ['--config', 'i247.yaml', '--issue', '8', '--section', 'nextCommand'],
      ['--input', request],
    ]) {
      process.chdir(alpha);
      let output = '';
      runCli(['briefing', '--role', 'reviewer', ...selectors], text => { output += text; });
      const [command] = shellCommands(JSON.parse(output));
      expect(command.slice(0, 3)).toEqual(['i247', '--config', selected]);
      transport.reset();
      expect(() => execFileSync(binary, command.slice(1), { cwd: beta, env: transport.env, stdio: 'pipe', timeout: 15000 })).toThrow();
      expect(transport.calls()).toContain('repos/example/alpha/issues/8');
      expect(transport.calls()).not.toContain('repos/example/beta/');
    }
  } finally { process.chdir(original); transport.remove(); }
}, 60000);
