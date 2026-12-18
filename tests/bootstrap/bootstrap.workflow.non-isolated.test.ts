import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { expect, it, onTestFinished } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { z } from 'zod';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { parseConfig } from '../../src/config/config.js';
import { readStartupBriefing, startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';
import { configuration } from '../fixtures/fixture.js';
import { decisionsFor } from '../../src/config/decision-policy.js';

it.each([false, true])('briefs every role from the no-acceptor workflow (renamed: %s)', renamed => {
  const config = readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  if (renamed) {
    renameRoles(config, { lead: 'dispatcher' });
    for (const stage of Object.values(config.workflow!.stages)) {
      if ('roles' in stage.owner) stage.owner.roles = stage.owner.roles.map(role => role === 'lead' ? 'dispatcher' : role);
    }
  }
  // Review precedes CI in the observed alternative process.
  const stages = config.workflow!.stages;
  stages.build.criteria = ['TASK-IMPL'];
  stages.inspect.transitions[1].to = 'ci';
  stages.ci = { owner: stages.ship.owner, entry: ['Review passed'], output: 'CI evidence', terminal: false, criteria: ['TASK-CHECK'], transitions: [{ to: 'ship', when: 'CI passed' }] };
  for (const role of Object.keys(config.roles)) {
    const source = startupContext(parseConfig(config), role, 'compact');
    const sequence = readStartupBriefing(source).decisionSequence;
    for (const output of [source, renderBriefing(source)]) {
      expect(output).not.toMatch(/acceptor|reviewer|assign review after results/i);
      expect(output).toContain('inspect (inspector)');
      expect(output).toContain(`ci (${config.workflow!.entry!.roles[0]})`);
      expect(output).toContain('ci when Approved');
      expect(output).toContain('build when Changes requested');
    }
    if (role === 'inspector') expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).ci).toContain('Reuse exact-SHA CI at its configured stage');
    else if (role === 'builder') expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).ci).toContain('before independent decisions');
    else expect(readStartupBriefing(source).validation).not.toHaveProperty('ci');
    expect(source).not.toContain('On CI success publish task-impl immediately');
    if (role === 'builder') {
      expect(renderBriefing(source)).toContain('before independent decisions');
      expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).acEvidence).toContain('[gates] CI green; independent review');
      expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).acEvidence).not.toContain('product acceptance');
    }
    expect(sequence.indexOf('inspect (')).toBeLessThan(sequence.indexOf('ci ('));
    expect(sequence.indexOf('ci (')).toBeLessThan(sequence.indexOf('ship ('));
    if (role !== config.workflow!.entry!.roles[0]) expect(readStartupBriefing(source).communication).toContain(`your ${config.workflow!.entry!.roles[0]}`);
  }
});

const validationFieldsSchema = z.record(z.string(), z.string());

it('preserves the configured i247 sequence and roles for every specialist', () => {
  const config = readTrackedConfig('i247.yaml');
  const fixture = temporaryDirectory('workflow-briefing-');
  onTestFinished(fixture.remove);
  config.root = fixture.path;
  config.state.directory = '.state';
  delete config.scheduling;
  expect(config.roles.acceptor).toBeDefined();
  for (const role of Object.keys(config.roles)) {
    const source = startupContext(config, role, 'i247', undefined, undefined, false);
    const sequence = readStartupBriefing(source).decisionSequence;
    const stages = ['implementation (implementer)', 'ci (implementer)', 'review (reviewer)', 'delivery (coordinator)', 'done (coordinator)'];
    expect(sequence).not.toContain('acceptance (acceptor)');
    for (const stage of stages) expect(sequence).toContain(stage);
    expect(stages.map(stage => sequence.indexOf(stage))).toEqual(stages.map(stage => sequence.indexOf(stage)).sort((a, b) => a - b));
    expect(renderBriefing(source)).toContain('delivery when Review approves');
    if (role === 'implementer') expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).ci).toContain('After the local gate and push, publish task-impl for the current PR head.');
  }
});

it('describes legacy decisions without inventing absent roles or stages', () => {
  const config = configuration();
  expect(readStartupBriefing(startupContext(config, 'coordinator', 'example')).decisionSequence).toContain('review (reviewer) → acceptance (acceptor)');
  delete config.githubReadiness;
  expect(readStartupBriefing(startupContext(config, 'implementer', 'example')).decisionSequence).toContain('prerequisite order: none');
});

it('retains explicit human acceptance handoff requirements in role guidance', () => {
  const config = configuration();
  config.githubReadiness!.decisions = decisionsFor(config.githubReadiness!);
  config.githubReadiness!.decisions!.acceptance.humanHandoff = true;
  const context = readStartupBriefing(startupContext(config, 'acceptor', config.id));
  expect(context.decisionGuidance?.join('\n')).toContain('NOTES must contain ## For a human: URL or command, manual steps and expected result.');
});


it('publishes before CI for workflows without independent decisions', () => {
  const config = readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  const stages = config.workflow!.stages;
  stages.build.transitions = [{ to: 'ship', when: 'Candidate ready' }];
  delete stages.inspect;
  const source = startupContext(parseConfig(config), 'builder', 'compact');
  expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).ci).toContain('After the local gate and push, publish task-impl for the current PR head.');
  expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).acEvidence).toContain('[gates] CI green');
  expect(validationFieldsSchema.parse(readStartupBriefing(source).validation).acEvidence).not.toMatch(/independent review|product acceptance/);
});
