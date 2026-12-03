import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { notifyWorkflowEvent } from '../../src/notifications/workflow-notification.js';
import { acknowledgeManagementRolePass, managementReportLanguage, readManagementOwnerQuestions, readManagementRolePass, recordManagementTaskOutcome, routeManagementReport } from '../../src/runtime/management-observation.js';
import { claimPeriodicRole, savePeriodicReport } from '../../src/runtime/management-periodic-roles.js';
import { recordRoleFact } from '../../src/runtime/management-facts.js';
import { managementKey, recordManagementRun, stopManagement } from '../../src/runtime/management-state.js';
import { startupFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';

const run = 'management';
const issue = 917;
const report = 'What is happening now\nApproval is missing.\n\nWhat I did\nIdentified the unresolved scope.';
const turn = { run, issue, role: 'scope-owner', sessionId: 'bound-supervisor', id: 'host-alert' };

let fixture: ReturnType<typeof startupFixture>;

beforeEach(async () => {
  fixture = startupFixture();
  const { config, path } = fixture;
  config.roles.dispatcher.permissions.push('task.assign');
  config.roles['scope-owner'] = { profile: 'worker', permissions: ['supervision.read'] };
  config.topology.entrypoint = 'scope-owner';
  config.topology.actors = { ...config.topology.actors, 'scope-owner': { placement: 'standalone' } };
  config.githubReadiness!.testFixture = true;
  config.t3 = { environmentId: 'fixture', management: {
    ref: 'i247-management', params: { project: 'fixture', issue },
    intervals: { supervisorWaitMs: 1000, coordinatorWaitMs: 1000 },
  } };
  writeFileSync(path, stringify(config));
  await recordManagementRun(config, managementKey(path), () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fixture.remove();
});

it('persists bounded handoffs and escalations once and refuses out-of-scope or stopped actions', async () => {
  const { config, path } = fixture;
  const handoff = { ...turn, action: 'handoff' as const, report };
  const coordinator = { ...handoff, role: 'dispatcher', sessionId: 'bound-coordinator' };
  expect(managementReportLanguage(path)).toBe('en');
  await expect(readManagementRolePass(path, run, 'dispatcher')).resolves.toMatchObject({ fact: null });
  await expect(routeManagementReport(path, { ...handoff, issue: 918 })).rejects.toThrow('owner-selected');
  await expect(routeManagementReport(path, { ...handoff, run: 'unrelated' })).rejects.toThrow('owner-selected');
  await expect(routeManagementReport(path, { ...handoff, sessionId: '' })).rejects.toThrow('Forbidden');
  await expect(routeManagementReport(path, coordinator)).rejects.toThrow('cannot route');
  config.roles['scope-owner'].permissions = [];
  writeFileSync(path, stringify(config));
  await expect(routeManagementReport(path, handoff)).rejects.toThrow('Forbidden: supervision.read');
  config.roles['scope-owner'].permissions = ['supervision.read'];
  writeFileSync(path, stringify(config));
  const receipt = await routeManagementReport(path, handoff);
  await expect(routeManagementReport(path, { ...handoff, report: 'changed' })).resolves.toEqual(receipt);
  await expect(readManagementRolePass(path, run, 'dispatcher')).resolves.toMatchObject({
    fact: { id: receipt.id, observation: { source: 'management-report', issue, report } },
  });
  await expect(routeManagementReport(path, { ...coordinator, action: 'escalate' })).resolves.toMatchObject({ status: 'recorded' });
  await expect(readManagementRolePass(path, run, 'scope-owner')).resolves.toMatchObject({ fact: { observation: { report } } });
  await expect(acknowledgeManagementRolePass(path, run, 'dispatcher', receipt.id!, true)).resolves.toBe(true);
  await stopManagement(config, managementKey(path));
  await expect(acknowledgeManagementRolePass(path, run, 'dispatcher', receipt.id!, true)).rejects.toThrow('STOP is active');
  await expect(routeManagementReport(path, handoff)).rejects.toThrow('STOP is active');
});

it('reports no pending owner questions before management is installed', async () => {
  await withStartupFixture(async ({ path }) => {
    expect(readManagementOwnerQuestions(path, run, turn.role)).toEqual([]);
  });
});

it('retains the exact undelivered owner question after the next scheduled pass reports no action', async () => {
  const { config, path } = fixture;
  config.t3!.management!.periodicRoles = { 'scope-owner': { interval: '5m' } };
  writeFileSync(path, stringify(config));
  const clock = vi.spyOn(Date, 'now');
  try {
    const { role } = turn;
    clock.mockReturnValue(1_000);
    await expect(claimPeriodicRole(path, run, role, 'initial')).resolves.toMatchObject({ kind: 'wait' });
    clock.mockReturnValue(301_000);
    await expect(claimPeriodicRole(path, run, role, 'first')).resolves.toMatchObject({ kind: 'start' });
    const blocker = await routeManagementReport(path, {
      ...turn, role: 'dispatcher', action: 'escalate', report: 'The implementer needs a scope decision.',
    });
    const question = 'Should issue #917 include the optional follow-up?';
    await expect(routeManagementReport(path, { ...turn, action: 'escalate', report: question }))
      .resolves.toMatchObject({ status: 'disabled' });
    await savePeriodicReport(path, role, `${run}/first`, question, null);
    const second = { audience: role, id: 'second-blocker' };
    await recordRoleFact(config, managementKey(path), run, second, () => ({
      source: 'management-report', observedAt: new Date().toISOString(), issue: 918, report: 'Separate issue needs attention.',
    }));
    await acknowledgeManagementRolePass(path, run, role, blocker.id!, true);

    clock.mockReturnValue(601_000);
    await expect(claimPeriodicRole(path, run, role, 'next')).resolves.toMatchObject({ kind: 'start' });
    const pendingOwnerQuestions = [{ issue, report: question, status: 'disabled' }];
    await expect(readManagementRolePass(path, run, role)).resolves.toMatchObject({
      fact: { id: second.id, observation: { issue: 918, report: 'Separate issue needs attention.' } },
    });
    expect(readManagementOwnerQuestions(path, run, role)).toMatchObject(pendingOwnerQuestions);
    await savePeriodicReport(path, role, `${run}/next`, 'No action', null);
    await acknowledgeManagementRolePass(path, run, role, second.id, true);
    await expect(readManagementRolePass(path, run, role)).resolves.toMatchObject({ fact: null });
    expect(readManagementOwnerQuestions(path, run, role)).toMatchObject(pendingOwnerQuestions);
  } finally {
    clock.mockRestore();
  }
});

it('sends a supervisor escalation through the existing owner channel without duplicating success or an uncertain send', async () => {
  const { config, path } = fixture;
  const escalation = { ...turn, action: 'escalate' as const, report };
  await expect(routeManagementReport(path, escalation)).resolves.toMatchObject({ status: 'disabled' });
  const [pending] = readManagementOwnerQuestions(path, run, turn.role);
  config.notifications = { workflowOrigin: 'https://t3.example.test', channels: { owner: {
    driver: 'telegram', events: ['management-escalation'], tokenEnv: 'I247_REPORT_TOKEN', chatIdEnv: 'I247_REPORT_CHAT',
  } } };
  writeFileSync(path, stringify(config));
  vi.stubEnv('I247_REPORT_TOKEN', 'fixture-token');
  vi.stubEnv('I247_REPORT_CHAT', 'fixture-chat');
  const send = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', send);
  await expect(notifyWorkflowEvent(config, path, { type: 'management-escalation', payload: { issue, report } }, ['report'], 'another-run'))
    .resolves.toMatchObject({ status: 'unknown' });
  const receipt = await routeManagementReport(path, { ...escalation, id: pending.id, report: pending.report });
  expect(receipt.status).toBe('sent');
  expect(readManagementOwnerQuestions(path, run, turn.role)).toEqual([]);
  await expect(routeManagementReport(path, escalation)).resolves.toEqual(receipt);
  expect(send).toHaveBeenCalledOnce();
  expect(String(send.mock.lastCall?.[1]?.body)).toContain('Identified the unresolved scope.');
  const failed = { ...escalation, id: 'pending-blocker', report: 'Should the accepted scope be revised?' };
  await recordRoleFact(config, managementKey(path), run, { audience: failed.role, id: failed.id }, () => ({
    source: 'host-load', observedAt: '2026-11-30T15:20:00.000Z', load5: 40, reason: null,
  }));
  send.mockRejectedValueOnce(new Error('transport unavailable'));
  await expect(routeManagementReport(path, failed)).resolves.toMatchObject({ status: 'unknown' });
  await expect(routeManagementReport(path, failed)).resolves.toMatchObject({ status: 'unknown' });
  expect(send).toHaveBeenCalledTimes(2);
  await expect(readManagementRolePass(path, run, failed.role)).resolves.toMatchObject({ fact: { id: failed.id } });
  expect(readManagementOwnerQuestions(path, run, failed.role)).toMatchObject([{ issue, report: failed.report, status: 'unknown' }]);
});

const candidate = { repository: 'team/target', pr: 21, head: 'a'.repeat(40) };
const reason = 'Review blocked delivery';

it.each([
  { outcome: { candidate }, observation: { source: 'delivery-ready', requirements: 'approved', ...candidate } },
  { outcome: { reason }, observation: { source: 'management-report', report: reason } },
])('retains the task outcome for the coordinator', async ({ outcome, observation }) => {
  const { path } = fixture;
  const assignment = { run, issue, requirements: 'approved' };
  await expect(recordManagementTaskOutcome(path, { ...assignment, issue: 918 }, outcome)).rejects.toThrow('owner-selected');
  await expect(recordManagementTaskOutcome(path, assignment, outcome)).resolves.toBe(true);
  await expect(readManagementRolePass(path, run, 'dispatcher')).resolves.toMatchObject({
    fact: { observation: { ...observation, issue } },
  });
});
