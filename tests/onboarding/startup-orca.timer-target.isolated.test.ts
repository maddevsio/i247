import { expect } from 'vitest';
import { automationId, instruction, interval, orcaTest, profile, workspace } from '../fixtures/onboarding/startup-orca.js';

orcaTest('restricts startup to reconciliation when an explicit automation ID disagrees with readback', async ({ host, save, inspect, render }) => {
  save({ mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, automationId });
  host.inventory = [{ id: automationId, name: 'recorded timer', workspaceId: workspace }];
  Object.assign(host.timer, { enabled: true, surface: null });
  const mismatch = [
    { id: 'other-timer' }, { workspaceMode: 'new-per-run' }, { workspaceId: 'other-worktree' }, { agentId: 'claude' },
  ];
  const prohibited = /disabl|continue in orca workspace automations|reconfigure|open in|reuse session|run now|discovery prompt/i;
  for (const observed of mismatch) {
    const original = { ...host.timer };
    Object.assign(host.timer, observed);
    const report = await inspect();
    expect(report.overall).toMatch(/^Reconcile the saved automation target.*Expected .*Observed /);
    expect(report.overall).toContain(JSON.stringify(Object.values(observed)[0]));
    expect(report.prompt).toBeUndefined();
    expect(await render('text')).not.toMatch(prohibited);
    Object.assign(host.timer, original);
  }
});

orcaTest('requires profile confirmation on the exact saved automation before Run now', async ({ host, save, inspect, installation }) => {
  const plan = { mode: 'periodic', workspaceId: workspace, interval, timezone: 'UTC', instruction, observedProfile: profile };
  host.inventory = [{ id: automationId, name: `i247:${installation}:dispatcher`, workspaceId: workspace }];
  save({ ...plan, automationId });
  host.timer.prompt = (await inspect()).prompt!;
  for (const confirmation of [{}, { automationId: 'superseded-timer' }]) {
    save({ ...plan, ...confirmation });
    const report = await inspect();
    expect(report.next).toMatch(/record automationId and observedProfile together|after reconciling identity/);
    expect(report.overall).not.toMatch(/Run now|install the discovery prompt/i);
  }
  save({ ...plan, automationId });
  expect((await inspect()).overall).toContain('Run now once on disabled automation actual-timer');
});
