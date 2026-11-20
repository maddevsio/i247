import { execFileSync } from 'node:child_process';
import { expect, it, onTestFinished } from 'vitest';
import { readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { twoTargetConfigFile } from '../fixtures/config-examples.js';

it('keeps each selected target in executable bootstrap and command-help handoffs', () => {
  const targets = twoTargetConfigFile();
  onTestFinished(targets.remove);
  for (const project of ['alpha', 'beta']) {
    const config = targets.paths[project];
    const bootstrap = readStartupBriefing(execFileSync('bin/i247', ['briefing', '--format', 'json', '--role', 'implementer', '--config', config], { encoding: 'utf8', timeout: 30000 }));
    const selectors = `--config '${config}'`;
    for (const command of [bootstrap.prReadiness?.start, bootstrap.prReadiness?.check]) expect(command).toContain(selectors);
    expect(bootstrap.next).toContain('docs/task-verbs.md');
    const guidance = `${process.cwd()}/bin/i247 command-help --format json --role implementer ${selectors} task-update`;
    const help: unknown = JSON.parse(execFileSync('sh', ['-c', guidance], { encoding: 'utf8', timeout: 30000 }));
    expect(help).toHaveProperty('command', expect.stringContaining(`--config '${config}'`));
    expect(help).not.toHaveProperty('command', expect.stringContaining('--project'));
    expect(help).toHaveProperty('next', expect.stringContaining(selectors));
  }
}, 60000);
