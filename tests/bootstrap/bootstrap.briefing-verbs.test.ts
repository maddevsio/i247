import { expect, it } from 'vitest';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefing } from '../../src/output/briefing.js';
import * as roleFixture from '../fixtures/role-capability-fixture.js';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import { ciNext } from '../../src/ci/ci.js';
import { ciActionableBrief } from '../../src/ci/ci-brief.js';
import { renderCi } from '../../src/output/ci-status.js';

it('advertises read commands and only permitted role verbs in both briefing formats', () => {
  const config = configuration();
  const reads = ['briefing', 'task-status', 'pr-status', 'ci-status'];
  const roles = {
    coordinator: [...reads, 'capacity', 'task-assign', 'task-triage', 'task-reconcile', 'task-release', 'deliver', 'task-new', 'task-ready', 'task-edit', 'handover', 'deliver-queue'],
    implementer: [...reads, 'task-reconcile', 'task-start', 'task-impl'],
    reviewer: [...reads, 'review', 'decide'],
    acceptor: [...reads, 'decide'],
    observer: [...reads, 'capacity'],
  };
  for (const [role, names] of Object.entries(roles)) {
    const source = startupContext(config, role, 'example');
    const context = JSON.parse(source);
    for (const output of [source, renderBriefing(source)]) {
      if (role === 'coordinator') {
        expect(output).not.toContain('never ask the user');
        expect(output).toContain('outgoing agent runs i247 handover record');
        expect(output).toContain('Successor reads briefing, then i247 handover read');
      }
      else expect(output).toContain('Questions go to your coordinator via t3_thread_send (thread named in your assignment); never ask the user.');
    }
    if (['implementer', 'reviewer', 'acceptor'].includes(role)) {
      for (const output of [source, renderBriefing(source)]) {
        expect(output).toContain('/bin/i247');
        expect(output).toContain('--checkout <absolute-worker-worktree>');
      }
      expect(context.runtime).toContain(role === 'implementer' ? 'task-start' : 'decide');
    }
    if (context.decisionGuidance) expect(renderBriefing(source)).toContain('16000 characters');
    expect(context.commands.map((entry: { command: string }) => entry.command)).toEqual((role === 'coordinator' ? [...names, 'board', 'finding'] : [...names, 'handover']).map(name => `i247 ${name}`));
    for (const output of [source, renderBriefing(source)]) {
      if (role === 'coordinator') expect(output).toContain('message every agent of the task: delivered — run task-cleanup and finish');
      else if (role !== 'observer') {
        expect(JSON.parse(source).cleanup).toMatch(/^After the task is delivered: '.+\/bin\/i247' task-cleanup/);
        expect(output).toContain(`--role ${role} --session <actual-T3-thread-id> --issue N`);
      } else expect(context.cleanup).toBeNull();
      for (const legacy of ['task-update', 'task-decision', 'command-help', 'pr-check', 'pr-status-update', 'task-deliver', 'ci-check', 'verify']) {
        expect(output).not.toMatch(new RegExp(`i247 ${legacy}\\b`));
      }
      if (!context.decisionGuidance || output === source) {
        expect(output).toContain('pr-status-update, pr-check and task-deliver require explicit trusted ROLE and SESSION');
        expect(output).toContain('CI runs the same make check on the exact SHA');
        expect(output).toContain('Report the local result for that SHA');
      }
    }
  }
});

it('shows queued duration at observation time without changing CI facts or other states', () => {
  const evidence = nativeCiEvidence();
  for (const [status, runStatus, age, expected] of [
    ['pending', 'queued', 125900, 'queued 125s'],
    ['pending', 'queued', -1000, 'queued 0s'],
    ['pending', 'in_progress', 125900, null],
    ['success', 'completed', 125900, null],
    ['no-run', null, 125900, null],
    ['pending', null, 125900, null],
  ] as const) {
    const snapshot = { ...evidence, status,
      observed_at: new Date(Date.parse(evidence.run.created_at) + age).toISOString(),
      run: runStatus ? { ...evidence.run, status: runStatus } : null };
    const original = JSON.stringify(snapshot);
    const next = ciNext(snapshot, 'feature');
    const output = renderCi({ ...snapshot, next, brief: ciActionableBrief(snapshot, next) });
    if (expected) expect(output).toContain(`queue: ${expected}\n`);
    else expect(output).not.toContain('queue:');
    expect(output.trim().split('\n').at(-1)).toMatch(/^next:/);
    expect(JSON.stringify(snapshot)).toBe(original);
  }
});

it('keeps product briefing within ten lines and makes human handoff explicit only when enabled', () => {
  const config = configuration();
  const policy = { roles: ['acceptor'], criterion: 'TASK-ACCEPTANCE', marker: 'Acceptance', verdicts: { positive: 'accept', negative: 'reject' }, required: 'all' as const, kind: 'agent' as const, guidance: 'product' as const, humanHandoff: false };
  config.projects.example.githubReadiness!.decisions = { acceptance: policy };
  const brief = () => renderBriefing(startupContext(config, 'acceptor', 'example'));
  expect(brief().trim().split('\n').length).toBeLessThanOrEqual(10);
  expect(brief()).toContain('every AC-NN');
  expect(brief()).not.toContain('NOTES must contain ## For a human');
  expect(brief()).toContain('i247 decide');
  expect(brief()).not.toContain('i247 review');
  policy.humanHandoff = true;
  expect(brief()).toContain('NOTES must contain ## For a human');
  expect(brief().trim().split('\n').length).toBeLessThanOrEqual(10);
  expect(renderBriefing(startupContext(config, 'coordinator', 'example'))).toContain('Assign acceptors after review passed');
});

it('advertises finding to a configured supervisor with publication authority', () => {
  const config = configuration();
  config.roles.supervisor = { profile: config.roles.coordinator.profile, permissions: ['github.update', 'finding.write', 'supervision.read'] };
  const source = startupContext(config, 'supervisor', 'example');
  expect(JSON.parse(source).commands.map((entry: { command: string }) => entry.command)).toContain('i247 finding');
});

it('keeps command grants and supervisor sections with renamed roles and explicit permissions', () => {
  const original = configuration();
  const renamed = structuredClone(original);
  const names = roleFixture.renameRoles(renamed);
  for (const [before, after] of Object.entries(names)) {
    const expected = JSON.parse(startupContext(original, before, 'example'));
    const actual = JSON.parse(startupContext(renamed, after, 'example'));
    expect(actual.commands).toEqual(expected.commands);
    expect(actual.supervision).toEqual(expected.supervision);
    expect(actual.communicationRules).toEqual(expected.communicationRules);
  }
  renamed.roles.supervisor = { profile: original.roles.supervisor.profile, permissions: ['github.update'] };
  const unprivileged = JSON.parse(startupContext(renamed, 'supervisor', 'example'));
  expect(unprivileged.supervision).toBeNull();
  expect(unprivileged.taskCreation).toBeNull();
  expect(unprivileged.commands.map((entry: { command: string }) => entry.command)).not.toContain('i247 finding');
  renamed.roles.supervisor.permissions = ['finding.write'];
  const noWrite = JSON.parse(startupContext(renamed, 'supervisor', 'example'));
  expect(noWrite.commands.map((entry: { command: string }) => entry.command)).not.toContain('i247 finding');
});
