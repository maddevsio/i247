import * as observation from '../../src/pr/observation.js';
import { expect, it, vi } from 'vitest';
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

it.each(['i247.yaml', 'tests/fixtures/workflow-no-acceptor.yaml'])('budgets every configured role with working rules first: %s', path => {
  const config = readTrackedConfig(path);
  const project = [config.id][0];
  vi.spyOn(observation, 'github').mockReturnValue({ state: 'open' });
  for (const role of Object.keys(config.roles)) {
    const source = startupContext(config, role, project, path);
    const rules = briefingRules(config, role, project, path);
    const output = renderBriefing(source, rules);
    budget(output);
    expect(output.split('\n').findIndex(line => line.startsWith('next:')) + 1).toBeLessThanOrEqual(30);
    const first = output.split('\n').slice(0, 30).join('\n');
    expect(first).toContain(config.t3?.management
      ? 'T3 management controls observation passes and task wakeups.'
      : 'While waiting for CI, assignment or decisions, end your turn; events wake you.');
    for (const rule of rules) expect(first).toContain(rule);
    for (const rule of config.operatingRules ?? []) {
      if (rule.appliesTo.includes(role)) expect(first).toContain(rule.text);
    }
    expect(output.indexOf('identity:')).toBeLessThan(output.indexOf('scheduling:'));
    expect(output.indexOf('next:')).toBeLessThan(output.indexOf('scheduling:'));
    expect(output.indexOf('next:')).toBeLessThan(output.indexOf('sections:'));
    if (role === 'acceptor') expect(output).toMatch(/acceptance/i);
    else expect(output).not.toMatch(/acceptance/i);
    if (readStartupBriefing(source).decisionGuidance) {
      expect(first).toContain('git switch --detach <sha>');
      expect(first).toContain('Run targeted tests only; reuse exact-SHA CI.');
    }
    if (role === 'acceptor') expect(first).toContain('Acceptance: ACCEPT|REJECT @ <sha>');
  }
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
  const startup = renderBriefingSection(source, 'startup');
  for (const rule of rules) expect(startup).toContain(rule.text);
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
  expect(context).toMatchObject(JSON.parse(startupContext(readTrackedConfig(fixture.path), 'implementer', 'example', fixture.path)));
  expect(context).not.toHaveProperty('workingRules');
  budget(await run());
  expect(JSON.parse(await run('--section', 'commands'))).toEqual(context.commands);
  expect(await run('--section', 'all')).toContain('policies:');
  await expect(run('--section', 'missing')).rejects.toThrow('Unknown briefing section');
});

it('prints the required startup sections without shortening their content', async () => {
  const config = configuration();
  const fixture = scopedConfigFile();
  const output: string[] = [];
  await runCli(['briefing', '--config', fixture.path, '--role', 'supervisor', '--section', 'startup'], value => output.push(value));
  const text = output.join('');
  expect(text.match(/^## .+$/gm)).toEqual([
    '## Project and role context', '## Role rules', '## Workflow route',
    '## Checks and next action',
  ]);
  const source = startupContext(readTrackedConfig(fixture.path), 'supervisor', 'example', fixture.path, undefined, false);
  expect(text).toContain(readStartupBriefing(source).decisionSequence);
  delete config.githubReadiness;
  const local = startupContext(config, 'implementer', 'example', undefined, undefined, false);
  expect(renderBriefingSection(local, 'startup')).toContain('## Checks and next action');
});

it('renders a selected startup section with copyable help and rejects unknown titles', async () => {
  const { path } = scopedConfigFile();
  const read = async (section: string, ...options: string[]) => {
    const output: string[] = [];
    await runCli(['briefing', '--config', path, '--role', 'reviewer', '--section', section, ...options], value => output.push(value));
    return output.join('');
  };
  vi.stubEnv('I247_INVOKED_LAUNCHER', undefined);
  try {
    const full = await read('startup-review');
    const decision = await read('startup-review:Independent decision');
    expect(full).toContain(decision.trimEnd());
    expect(decision).toMatch(/^## Independent decision\n/);
    expect(await read('startup-review:Checks and next action')).toContain(`i247 help --config '${path}' --role reviewer\n`);

    vi.stubEnv('I247_INVOKED_LAUNCHER', './release with spaces/i247.mjs');
    expect(await read('startup-review:Checks and next action', '--issue', '64')).toContain(
      `'./release with spaces/i247.mjs' help --config '${path}' --role reviewer --issue 64\n`,
    );
    await expect(read('startup:Independent decision')).rejects.toThrow('Unknown startup briefing section: Independent decision');
  } finally {
    vi.unstubAllEnvs();
  }
});
