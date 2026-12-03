import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { registerBinding, sessionBindingKey } from '../../src/config/state/bindings.js';
import * as status from '../../src/task/task-status.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';

const headings = ['Project and role context', 'Role rules', 'Workflow route', 'Checks and next action'];

function scenario() {
  const installation = initializedInstallation();
  const { config, file, temp } = installation;
  const path = join(temp.path, 'startup.json');
  const configure = (enabled: boolean) => {
    config.startupReport = enabled;
    writeFileSync(file, stringify(config));
  };
  const report = (sectionsRead: string[], assignmentId?: string) => writeFileSync(path, JSON.stringify({ sectionsRead, assignmentId }));
  const run = async (role: string, ...options: string[]) => {
    let text = '';
    await runCli(['briefing', '--config', file, '--role', role, ...options], chunk => { text += chunk; });
    return text;
  };
  const check = (role: string, ...options: string[]) => run(role, '--check-startup', path, ...options);
  return { ...installation, path, configure, report, run, check };
}

it('offers the optional report only when configured and validates a registered session', async () => {
  const s = scenario();
  expect(await s.run('coordinator', '--section', 'startup')).not.toContain('To check an optional report');
  await expect(s.check('coordinator', '--session', 'crd')).rejects.toThrow('startupReport: true');
  s.configure(true);
  expect(await s.run('coordinator', '--section', 'startup')).toContain('--session <actual-thread-id> --check-startup');
  expect(await s.run('coordinator')).not.toContain('To check an optional report');
  await expect(s.check('coordinator')).rejects.toThrow('requires --session');
  for (const args of [['--section', 'startup'], ['--dry-run'], ['--check-plan', s.path]]) {
    await expect(s.check('coordinator', '--session', 'crd', ...args)).rejects.toThrow('cannot be combined');
  }
  await expect(s.check('coordinator', '--session', 'crd')).rejects.toThrow('requires readable JSON');
  s.report(headings.slice(0, -1));
  await expect(s.check('coordinator', '--session', 'crd')).rejects.toThrow('Missing required briefing sections: Checks and next action');
  s.report(headings);
  await expect(s.check('coordinator', '--session', 'crd')).rejects.toThrow('current registered role session');
  registerBinding(s.config, 'coordinator', 'crd', 'Controlled T3 readback');
  await expect(s.check('coordinator', '--session', 'foreign')).rejects.toThrow('current registered role session');
  const before = s.store.read();
  expect(await s.check('coordinator', '--session', 'crd')).toContain('Startup report checked');
  expect(s.store.read()).toEqual(before);
});

it('checks the current reviewer assignment and requires the decision section', async () => {
  const s = scenario();
  s.config.topology.actors = { ...s.config.topology.actors, reviewer: { placement: 'delegate', parent: 'coordinator' } };
  s.configure(true);
  registerBinding(s.config, 'coordinator', 'crd', 'Controlled T3 parent receipt');
  registerBinding(s.config, sessionBindingKey('reviewer', 'reviewer-thread', '7'), 'reviewer-thread', 'Controlled T3 child receipt',
    { kind: 'delegate', role: 'reviewer', parentRole: 'coordinator', parentThreadId: 'crd', task: '7' });
  const projectTask = vi.spyOn(status, 'projectTaskStatus').mockReturnValue({ assignment: null,
    decisionAssignments: [{ id: 'current-review', active: true, role: 'reviewer', sessionId: 'reviewer-thread' }],
  } as ReturnType<typeof status.projectTaskStatus>);
  const check = () => s.check('reviewer', '--session', 'reviewer-thread', '--issue', '7', '--format', 'json');
  try {
    expect(await s.run('reviewer', '--issue', '7', '--section', 'startup')).toContain('--issue 7 --check-startup');
    s.report(headings, 'current-review');
    await expect(check()).rejects.toThrow('Independent decision');
    const reviewHeadings = [...headings, 'Independent decision'];
    s.report(reviewHeadings, 'old-review');
    await expect(check()).rejects.toThrow('assignmentId must match');
    s.report(reviewHeadings, 'current-review');
    expect(JSON.parse(await check())).toMatchObject({ assignmentId: 'current-review', issue: '7', session: 'reviewer-thread' });
    projectTask.mockReturnValue({ assignment: null,
      decisionAssignments: [{ id: 'new-review', active: true, role: 'reviewer', sessionId: 'other-thread' }],
    } as ReturnType<typeof status.projectTaskStatus>);
    await expect(check()).rejects.toThrow('does not own a current assignment');
    projectTask.mockReturnValue({ assignment: null, decisionAssignments: [] } as unknown as ReturnType<typeof status.projectTaskStatus>);
    s.report(reviewHeadings);
    await expect(check()).rejects.toThrow('assignmentId must match');
  } finally { projectTask.mockRestore(); }
});
