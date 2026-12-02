import { assign, checked, configured, data, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import * as fs from 'node:fs';
import { parseConfig } from '../../src/config/config.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

function auditorFixture() {
  const settings = configured();
  verbState.f.config.roles.auditor = { ...verbState.f.config.roles.reviewer };
  verbState.f.config.topology.actors = { ...verbState.f.config.topology.actors, auditor: { ...verbState.f.config.topology.actors.reviewer } };
  for (const policy of Object.values(settings.decisions!)) policy.roles = ['auditor'];
  return settings;
}

const actor = { role: 'auditor', sessionId: 'auditor' };
const decision = (purpose: string, verdict = 'accept') => run('decide', { purpose, pr: 17, verdict, notes: checked }, actor);

it('validates a shared auditor, assigns both scopes and publishes independent purpose-specific decisions through the CLI', async () => {
  auditorFixture();
  verbState.f.config = parseConfig(verbState.f.config);
  assign('auditor');
  expect(verbState.f.state().decisionAssignments[0].scope).toEqual(['REVIEW', 'ACCEPTANCE']);
  expect(() => decision('acceptance')).toThrow('Earlier decision review');
  run('review', { pr: 17, verdict: 'approve', notes: 'Reviewed candidate' }, actor);
  expect(assign('auditor').result).toMatchObject({ status: 'already assigned' });
  const directory = temporaryDirectory('shared-auditor-');
  const config = path.join(directory.path, 'config.json');
  fs.writeFileSync(config, JSON.stringify(verbState.f.config));
  await checkStartupBriefing(config);
  const argv = ['decide', '--config', config, '--role', 'auditor', '--session', 'auditor', '--issue', '8', '--pr', '17', '--verdict', 'accept', '--text', checked, '--purpose', 'acceptance'];
  await runCli(argv, () => {});
  await runCli(argv, () => {});
  expect(verbState.f.state().decisions).toEqual([
    expect.objectContaining({ purpose: 'review', scope: ['REVIEW'], verdict: 'passed' }),
    expect.objectContaining({ purpose: 'acceptance', scope: ['ACCEPTANCE'], verdict: 'passed' }),
  ]);
  expect(verbState.comments.map(c => c.body.split('\n')[0])).toEqual([
    `Inspection: APPROVE @ ${data.candidateSha}`, `Product: ACCEPT @ ${data.candidateSha}`,
  ]);
  directory.remove();
});

it('requires an explicit permitted purpose for a multi-purpose decide call', () => {
  auditorFixture(); assign('auditor');
  expect(() => run('decide', { pr: 17, verdict: 'accept', notes: checked }, actor)).toThrow('select --purpose');
  expect(() => decision('unknown')).toThrow('configured purpose');
  expect(decision('review', 'approve').result).toMatchObject({ status: 'published' });
});

it('allows projects to require separate agents for different purposes', () => {
  const settings = auditorFixture();
  settings.allowSharedDecisionAgent = false;
  expect(parseConfig(verbState.f.config).githubReadiness!.allowSharedDecisionAgent).toBe(false);
  run('task-assign', { targetRole: 'auditor', targetSession: 'auditor', purpose: 'review' }, data.actors.coordinator);
  decision('review', 'approve');
  expect(() => run('task-assign', { targetRole: 'auditor', targetSession: 'second', purpose: 'unknown' }, data.actors.coordinator)).toThrow('Assignment purpose');
  const assignment = { targetRole: 'auditor', targetSession: 'second', purpose: 'acceptance' };
  run('task-assign', assignment, data.actors.coordinator);
  expect(run('task-assign', assignment, data.actors.coordinator).result).toMatchObject({ status: 'already assigned' });
  expect(run('decide', { purpose: 'acceptance', pr: 17, verdict: 'accept', notes: checked }, { role: 'auditor', sessionId: 'second' }).result).toMatchObject({ status: 'published' });
});

it('never permits the implementer session to self-decide even with decision permissions', () => {
  auditorFixture();
  expect(() => assign('auditor', data.actors.implementer.sessionId)).toThrow('independent');
  assign('auditor');
  const state = verbState.f.state();
  state.decisionAssignments[0].sessionId = data.actors.implementer.sessionId;
  verbState.f.setState(state);
  expect(() => run('review', { pr: 17, verdict: 'approve', notes: checked }, { ...actor, sessionId: data.actors.implementer.sessionId })).toThrow('independent');
});

it('keeps shared legacy decision roles scoped to review and acceptance separately', () => {
  const settings = auditorFixture();
  delete settings.decisions;
  settings.decisionRoles = { review: ['auditor'], acceptance: ['auditor'] };
  verbState.f.config.roles.auditor.permissions.push('acceptance.record');
  assign('auditor');
  run('review', { pr: 17, verdict: 'approve', notes: checked }, actor);
  decision('acceptance');
  expect(verbState.f.state().decisions.map(d => d.scope)).toEqual([['REVIEW'], ['ACCEPTANCE']]);
});

it('refuses a second purpose by the same agent when shared decisions are disabled', () => {
  auditorFixture().allowSharedDecisionAgent = false;
  assign('auditor'); decision('review', 'approve');
  expect(() => decision('acceptance')).toThrow('separate agents');
});

async function checkStartupBriefing(config: string) {
  const briefing = async (section: string, role = 'auditor') => {
    const output: string[] = [];
    await runCli(['briefing', '--config', config, '--role', role, '--section', section], value => output.push(value));
    return output.join('');
  };
  expect(await briefing('startup-review')).toMatch(/Independent decision[\s\S]*Inspection: APPROVE/);
  expect(await briefing('startup-acceptance')).toMatch(/Independent decision[\s\S]*Product: ACCEPT/);
  await expect(briefing('startup-acceptance', 'coordinator')).rejects.toThrow('does not own the configured acceptance decision');
}
