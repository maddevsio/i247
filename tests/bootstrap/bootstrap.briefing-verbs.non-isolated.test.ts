import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { expect, it } from 'vitest';
import { readStartupBriefing, startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import * as roleFixture from '../fixtures/role-capability-fixture.js';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import { ciNext } from '../../src/ci/ci.js';
import { ciActionableBrief } from '../../src/ci/brief.js';
import { renderCi } from '../../src/ci/render-ci-status.js';

import { roleCommands, commandHelp } from '../../src/cli/command-catalog.js';
import { localFindingActor } from '../../src/findings/finding-authority.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { writeFileSync } from 'node:fs';

it('advertises read commands and only permitted role verbs in both briefing formats', () => {
  const config = configuration();
  config.workflow = deliveryWorkflowFixture();
  for (const role of ['coordinator', 'implementer', 'reviewer', 'acceptor']) {
    const source = startupContext(config, role, 'example');
    const context = readStartupBriefing(source);
    for (const output of [source, renderBriefing(source)]) {
      if (role === 'coordinator') {
        expect(output).not.toContain('never ask the user');
        expect(output).toContain('outgoing agent runs i247 handover record');
        expect(output).toContain('Successor reads briefing, then i247 handover read');
      }
      else expect(output).toContain('Questions go to your coordinator using the session named in your assignment; never ask the user.');
    }
    if (['implementer', 'reviewer', 'acceptor'].includes(role)) {
      for (const output of [source, renderBriefing(source)]) {
        expect(output).toContain("i247 ");
        expect(output).toContain('--checkout <absolute-worker-worktree>');
      }
      const decisionVerb = role === 'reviewer' ? 'review' : 'decide';
      expect(context.runtime).toContain(role === 'implementer' ? 'task-start' : decisionVerb);
    }
    if (context.decisionGuidance) expect(renderBriefing(source)).toContain('16000 characters');
    expect(context.commands).toEqual(roleCommands(config, role).filter(c => !context.decisionGuidance || !['i247 review', 'i247 decide'].includes(c.command) || c.command === `i247 ${role === 'reviewer' ? 'review' : 'decide'}`));
    for (const output of [source, renderBriefing(source)]) {
      if (role === 'coordinator') expect(output).toContain('message every agent of the task: delivered — run task-cleanup and finish');
      else {
        expect(readStartupBriefing(source).cleanup).toMatch(/^After the task is delivered: i247 task-cleanup/);
        expect(output).toContain(`--role ${role} --session <actual-session-id> --issue N`);
      }
      if (!context.decisionGuidance || output === source) {
        expect(output).toContain('pr-status-update, pr-check and task-deliver require explicit trusted ROLE and SESSION');
        if (context.decisionGuidance) expect(output).toContain('Run targeted tests only; reuse');
        else if (role === 'implementer') {
          expect(output).toContain("Exact-SHA CI must pass the project's configured gate");
          expect(output).toContain('Report the local result for that SHA');
        }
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

it('keeps product guidance within ten lines besides policies and makes human handoff explicit only when enabled', () => {
  const config = configuration();
  const policy = { roles: ['acceptor'], criterion: 'TASK-ACCEPTANCE', marker: 'Acceptance', verdicts: { positive: 'accept', negative: 'reject' }, required: 'all' as const, kind: 'agent' as const, guidance: 'product' as const, humanHandoff: false };
  config.githubReadiness!.decisions = { acceptance: policy };
  const brief = () => renderBriefing(startupContext(config, 'acceptor', 'example'));
  expect(brief().trim().split('\n').filter(line => !line.startsWith('policies:')).length).toBeLessThanOrEqual(10);
  expect(brief()).toContain('every AC-NN');
  expect(brief()).not.toContain('NOTES must contain ## For a human');
  expect(brief()).toContain('i247 decide');
  expect(brief()).not.toContain('i247 review');
  policy.humanHandoff = true;
  expect(brief()).toContain('NOTES must contain ## For a human');
  expect(brief().trim().split('\n').filter(line => !line.startsWith('policies:')).length).toBeLessThanOrEqual(10);
  expect(renderBriefing(startupContext(config, 'coordinator', 'example'))).toContain('acceptance (acceptor)');
});

function expectFindingCommand(briefing: ReturnType<typeof readStartupBriefing>) {
  expect(briefing.commands).toContainEqual(expect.objectContaining({ command: 'i247 finding' }));
}

it('advertises finding to a configured supervisor with publication authority', () => {
  const config = configuration();
  config.roles.supervisor = { profile: config.roles.coordinator.profile, permissions: ['github.update', 'finding.write', 'supervision.read'] };
  const source = startupContext(config, 'supervisor', 'example');
  expectFindingCommand(readStartupBriefing(source));
});

it('keeps command grants and supervisor sections with renamed roles and explicit permissions', () => {
  const original = configuration();
  const renamed = structuredClone(original);
  const names = roleFixture.renameRoles(renamed);
  for (const [before, after] of Object.entries(names)) {
    const expected = readStartupBriefing(startupContext(original, before, 'example'));
    const actual = readStartupBriefing(startupContext(renamed, after, 'example'));
    expect(actual.commands).toEqual(expected.commands);
    expect(actual.supervision).toEqual(JSON.parse(JSON.stringify(expected.supervision).replaceAll('--role supervisor', `--role ${after}`)));
    expect(actual.communicationRules).toEqual(expected.communicationRules.map(rule => rule.id === 'relay'
      ? { ...rule, text: rule.text.replace('recipient for coordinator', 'recipient for dispatcher') } : rule));
    if (before === 'supervisor') {
      expect(actual.supervision?.startup.start).toContain(`--role ${after}`);
      expect(actual.supervision?.findings.command).toContain(`--role ${after}`);
      expect(JSON.stringify(actual.supervision)).not.toContain('--role supervisor');
    }
  }
  renamed.roles.supervisor = { profile: original.roles.supervisor.profile, permissions: ['github.update'] };
  renamed.topology.actors = { ...renamed.topology.actors, supervisor: { placement: 'standalone' } };
  const unprivileged = readStartupBriefing(startupContext(renamed, 'supervisor', 'example'));
  expect(unprivileged.supervision).toBeNull();
  expect(unprivileged.taskCreation).toBeNull();
  expectFindingCommand(unprivileged);
  renamed.roles.supervisor.permissions = ['finding.write'];
  const noWrite = readStartupBriefing(startupContext(renamed, 'supervisor', 'example'));
  expectFindingCommand(noWrite);
});

it('uses launcher defaults safely and carries waiting and exact decision guidance', () => {
  const config = configuration();
  const defaultConfig = `${process.cwd()}/i247.yaml`;
  expect(readStartupBriefing(startupContext(config, 'reviewer', 'example')).runtime).not.toContain('--config');
  const absolute = readStartupBriefing(startupContext(config, 'reviewer', 'example', defaultConfig));
  expect(absolute.runtime).toContain(`--config '${defaultConfig}'`);
  expect(absolute.runtime).toContain(' review --role reviewer');
  expect(absolute.prReadiness?.completion).toContain(' review ');
  expect(absolute.decisionGuidance?.join(' ')).toContain('Review: APPROVE|CHANGES @ <sha>');
  for (const role of Object.keys(config.roles)) {
    const source = startupContext(config, role, 'example');
    expect(renderBriefing(source)).toContain('While waiting for CI, assignment or decisions, end your turn; events wake you.');
  }
});

it('advertises local reads independently of GitHub permissions while enforcing finding.write for mutation', () => {
  const s = initializedInstallation();
  const role = 'coordinator';
  s.config.roles[role].permissions = [];
  writeFileSync(s.file, JSON.stringify(s.config));
  const values = { config: s.file, project: s.config.id, role, session: 'actual' };
  expect(roleCommands(s.config, role).map(entry => entry.command)).toContain('i247 finding');
  expect(commandHelp(s.config, role, 'finding', s.config.id, s.file).flags).toContain('--operation');
  expect(localFindingActor(values, false).id).toBe(s.config.id);
  expect(() => localFindingActor(values, true)).toThrow('Forbidden: finding.write');
  s.config.roles[role].permissions = ['finding.write'];
  writeFileSync(s.file, JSON.stringify(s.config));
  expect(localFindingActor(values, true).id).toBe(s.config.id);
  expect(roleCommands(s.config, role).map(entry => entry.command)).not.toContain('i247 task-new');
});
