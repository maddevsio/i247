import * as observation from '../../src/pr/observation.js';
import * as schedules from '../../src/schedules/schedule-observations.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { briefingRules } from '../../src/bootstrap/briefing-rules.js';
import { renderBriefing, renderBriefingSection } from '../../src/bootstrap/render-briefing.js';
import { runCli } from '../../src/cli/cli.js';
import { configuration, scopedConfigFile } from '../fixtures/fixture.js';
import { parseConfig } from '../../src/config/config.js';

function budget(text: string) {
  expect(text).toMatch(/^next:/m);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(4096);
  expect(text.trim().split('\n').every(line => Array.from(line).length <= 300)).toBe(true);
}

const roleCases = ['i247.yaml', 'tests/fixtures/workflow-no-acceptor.yaml'].flatMap(path => {
  const config = readTrackedConfig(path);
  return Object.keys(config.roles).map(role => ({ path, config, role }));
});

it.each(roleCases)('budgets $role with working rules first: $path', ({ path, config, role }) => {
  const github = vi.spyOn(observation, 'github').mockReturnValue({ state: 'open' });
  const schedule = vi.spyOn(schedules, 'scheduleStatus').mockReturnValue({
    project: config.id, installationId: null, audience: [], available: true,
    healthy: true, actNow: false, actionable: 0, unknown: 0, schedules: [], desiredRevision: 'test',
    loop: { state: 'inactive' }, hint: '',
  });
  onTestFinished(() => {
    github.mockRestore();
    schedule.mockRestore();
  });
  const project = config.id;
  const source = startupContext(config, role, project, path);
  const rules = briefingRules(config, role, project, path);
  const output = renderBriefing(source, rules);
  budget(output);
  expect(output.split('\n').findIndex(line => line.startsWith('next:')) + 1).toBeLessThanOrEqual(30);
  const first = output.split('\n').slice(0, 30).join('\n');
  expect(first).toContain('While waiting for CI, assignment or decisions, end your turn; events wake you.');
  for (const rule of rules) expect(first).toContain(rule);
  for (const rule of config.operatingRules ?? []) {
    if (rule.appliesTo.includes(role)) expect(first).toContain(rule.text);
  }
  expect(output.indexOf('identity:')).toBeLessThan(output.indexOf('scheduling:'));
  expect(output.indexOf('next:')).toBeLessThan(output.indexOf('scheduling:'));
  expect(output.indexOf('next:')).toBeLessThan(output.indexOf('sections:'));
  expect(output).not.toMatch(/acceptance/i);
  if (readStartupBriefing(source).decisionGuidance) {
    expect(first).toContain('git switch --detach <sha>');
    expect(first).toContain('Run targeted tests only; reuse exact-SHA CI.');
  }
  if (role === 'acceptor') expect(first).toContain('No decision for this role in the configured workflow');
});

it('takes prose limits and gates from another project and handles absent readiness', () => {
  const config = configuration();
  config.id = 'notetaker';
  config.githubReadiness!.prBody = { summaryLimit: 300, notesLimit: 123 };
  for (const role of Object.keys(config.roles)) {
    const rules = briefingRules(config, role, 'notetaker', 'i247.yaml');
    const output = renderBriefing(startupContext(config, role, 'notetaker'), rules);
    budget(output);
    expect(output.split('\n').findIndex(line => line.startsWith('next:')) + 1).toBeLessThanOrEqual(30);
    if (config.roles[role].permissions.includes('work.submit')) {
      expect(output).toContain('task-impl --notes limit: 123 characters.');
      expect(output).toContain('run make check');
    }
  }
  delete config.githubReadiness;
  expect(briefingRules(config, 'implementer', 'notetaker', 'i247.yaml').join('\n')).toContain('400 characters');
});

it('keeps the default supervisor brief pointing at the closed-loop guidance', () => {
  const config = configuration();
  const source = startupContext(config, 'supervisor', 'example');
  const output = renderBriefing(source, briefingRules(config, 'supervisor', 'example', 'tests/fixtures/factory.yaml'));
  budget(output);
  expect(output).toContain('supervision.closedLoop: fresh briefing/handover/coordinator facts');
  expect(output).toContain('supervision.findings: Discover findings');
  expect(output).not.toContain('#147');
});

it('bounds long optional guidance without folding required operating rules', () => {
  const original = readStartupBriefing(startupContext(configuration(), 'implementer', 'example'));
  const context = {
    ...original,
    next: 'я'.repeat(1000),
    nextCommand: 'я'.repeat(1000),
    runtime: 'x'.repeat(1000),
    project: { ...original.project, context: { ...original.project.context, entry: 'x'.repeat(1000) } },
    operatingRules: [],
    validation: { ...original.validation, extra: null },
    adrs: [{ id: 'working', title: 'Working decision' }],
    sensorAlerts: [{ id: 'board', thresholds: [{ path: 'tasks', value: 1, above: 0 }], data: {} }],
  };
  const output = renderBriefing(JSON.stringify(context), ['x'.repeat(1000)]);
  budget(output);
  expect(output).toContain('rule: see --section all');
  expect(output).toContain("next: see --section next for the configured task-status command");
  expect(renderBriefing(startupContext(configuration(), 'reviewer', 'example'))).toContain('decisionGuidance:');
  const compact = { ...context, operatingRules: [] };
  for (const runtime of [null, undefined, '']) {
    budget(renderBriefing(JSON.stringify({ ...compact, runtime, artifactGuidance: 'Line one.\nLine two.' })));
  }
  const commandOnly = { ...compact, runtime: '', artifactGuidance: 'Line one.\nLine two.', nextCommand: undefined, next: 'i247 task-status --issue 8' };
  expect(renderBriefing(JSON.stringify(commandOnly))).toContain('next: i247 task-status --issue 8');
});

it('shows all applicable rules verbatim beyond the compact byte budget', () => {
  const rules = Array.from({ length: 6 }, (_, i) => ({
    id: `rule-${i}`, text: `${'я'.repeat(260)}\ni247 deliver ${i}`, appliesTo: ['coordinator'], until: null, source: 'owner',
  }));
  const config = parseConfig({ ...configuration(), operatingRules: rules });
  const source = startupContext(config, 'coordinator', 'example', '/target with spaces/i247.yaml');
  const text = renderBriefing(source);
  for (const rule of rules) expect(text).toContain(`operatingRules: ${rule.id} [active]: ${rule.text}`);
  expect(readStartupBriefing(source).nextCommand).toContain("i247 --config '/target with spaces/i247.yaml'");
  expect(text).toContain('scheduling:');
});

it('keeps JSON complete and serves indexed sections without changing startup data', async () => {
  const fixture = scopedConfigFile();
  const args = ['briefing', '--config', fixture.path, '--role', 'implementer'];
  const output: string[] = [];
  const run = async (...extra: string[]) => { await runCli([...args, ...extra], value => output.push(value)); return output.pop()!; };
  const source = await run('--format', 'json');
  const context = readStartupBriefing(source);
  expect(context).toMatchObject(JSON.parse(startupContext(readTrackedConfig(fixture.path), 'implementer', 'example', fixture.path, undefined, true, { backend: null, sessionId: null })));
  expect(context).not.toHaveProperty('workingRules');
  budget(await run());
  expect(JSON.parse(await run('--section', 'commands'))).toEqual(context.commands);
  expect(await run('--section', 'all')).toContain('policies:');
  const startup = await run('--section', 'startup');
  for (const header of ['Project and role context', 'Role rules', 'Workflow route', 'Checks and next action']) {
    expect(startup).toContain(`## ${header}`);
  }
  expect(startup).toContain(context.permissions.join(', '));
  expect(startup).toContain(context.runtime);
  expect(await run('--section', 'startup:Role rules')).toContain('## Role rules');
  await expect(run('--section', 'startup:missing')).rejects.toThrow('Unknown startup briefing section');
  await expect(run('--section', 'missing')).rejects.toThrow('Unknown briefing section');
});

it.each(['supervisor', 'reviewer'])('renders the applicable startup route for %s', async role => {
  const fixture = scopedConfigFile();
  let output = '';
  await runCli(['briefing', '--config', fixture.path, '--role', role, '--section', 'startup'], value => { output += value; });
  expect(output).toContain(role === 'reviewer' ? '## Independent decision' : 'Supervision duties');
});

it('keeps role reading pointers and operating rules in required startup sections', () => {
  const config = configuration();
  config.roles.implementer.context = [
    { path: 'README.md', why: 'Read project basics' },
    { path: 'docs/worker-protocol.md', section: 'Admission', why: 'Follow the task start protocol' },
  ];
  config.operatingRules = [{ id: 'pilot-rule', text: 'Check the current scope.', appliesTo: ['implementer'], until: null, source: 'owner' }];
  const source = startupContext(parseConfig(config), 'implementer', 'example', undefined, undefined, false);
  const context = renderBriefingSection(source, 'startup:Project and role context');
  expect(context).toContain('README.md — Read project basics');
  expect(context).toContain('docs/worker-protocol.md § Admission — Follow the task start protocol');
  expect(renderBriefingSection(source, 'startup:Role rules')).toContain('pilot-rule [active]: Check the current scope.');
});

it('renders startup checks for a project without GitHub readiness', () => {
  const config = configuration();
  delete config.githubReadiness;
  delete config.workflow;
  const source = startupContext(parseConfig(config), 'coordinator', 'example', undefined, undefined, false);
  expect(renderBriefingSection(source, 'startup:Checks and next action')).toContain('Next action');
});
