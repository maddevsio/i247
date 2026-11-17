import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { targetConfigs } from '../fixtures/bootstrap-fixture.js';

it('keeps each selected target in executable bootstrap and command-help handoffs', () => {
  for (const project of ['alpha', 'beta']) {
    const config = targetConfigs[project];
    const bootstrap = JSON.parse(execFileSync('bin/i247', ['briefing', '--format', 'json', '--role', 'implementer', '--project', project, '--config', config], { encoding: 'utf8', timeout: 30000 }));
    const selectors = `--project '${project}' --config '${config}'`;
    for (const command of [bootstrap.prReadiness.start, bootstrap.prReadiness.check]) expect(command).toContain(selectors);
    expect(bootstrap.next).toContain('docs/task-verbs.md');
    const guidance = `${process.cwd()}/bin/i247 command-help --format json --role implementer ${selectors} task-update`;
    const help = JSON.parse(execFileSync('sh', ['-c', guidance], { encoding: 'utf8', timeout: 30000 }));
    expect(help.command).toContain(`--config '${config}'`);
    expect(help.command).not.toContain('--project');
    expect(help.next).toContain(selectors);
  }
}, 60000);
