import { vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { writeFileSync, readFileSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { githubExec } from '../../src/github/github-process.js';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub read'); }) }));

import { expect, it } from 'vitest';
import { readStartupBriefing, startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails } from '../../src/bootstrap/render-briefing.js';
import { repositoryAlias } from '../../src/github/repository-alias.js';
import { consumerConfig, consumerConfigPath } from '../fixtures/config-fixture.js';

const configDocumentSchema = z.record(z.string(), z.unknown());
const roles = ['steward', 'dispatcher', 'builder', 'auditor', 'validator'];

function expectSelectedProjectFacts(source: string) {
  const context = readStartupBriefing(source);
  expect(context.project).toMatchObject({ id: 'consumer', root: '/tmp/consumer' });
  expect(context.project.context).toEqual({ entry: 'PRODUCT.md', directory: 'handbook', product: 'PRODUCT.md', architecture: 'handbook/architecture.md', reference: 'handbook/interfaces.md' });
  expect(context.role).toEqual(expect.any(String));
  expect(context.runtime).toContain(`--config '${consumerConfigPath}'`);
  expect(context.runtime).toContain(`--role ${context.role}`);
  expect(context.next).toContain(`--config '${consumerConfigPath}'`);
  expect(source).not.toMatch(/#147|#148/);
  expect(source).not.toContain('maddevsio/i247/issues');
  expect(source).not.toContain("--project 'i247'");
  expect(source).not.toContain('--role supervisor');
  expect(source).not.toMatch(/(^|[\s(])docs\/[a-z-]+\.md/);
  for (const match of source.match(/maddevsio\/i247[^"\\\s]*/g) ?? []) {
    expect(match).toMatch(/^maddevsio\/i247\/blob\/main\/(?:docs\/|\.github\/ISSUE_TEMPLATE\/task\.md$)/);
  }
}

it('renders an unrelated consumer startup from its renamed roles, topology and context', () => {
  const config = consumerConfig();
  for (const role of roles) {
    const source = startupContext(config, role, 'consumer', consumerConfigPath);
    expect(readStartupBriefing(source) as unknown).toHaveProperty('role', role);
    expectSelectedProjectFacts(source);
  }
  const text = renderBriefingDetails(startupContext(config, 'steward', 'consumer', consumerConfigPath));
  expect(text).toContain('briefing · steward · consumer');
  expect(text).toContain(`--config '${consumerConfigPath}'`);
  expect(text).toContain('https://github.com/maddevsio/i247/blob/main/docs/');
});

it('uses the configured supervision role and finding discovery while preserving #722 behavior', () => {
  const context = readStartupBriefing(startupContext(consumerConfig(), 'steward', 'consumer', consumerConfigPath));
  const { supervision } = context;
  if (!supervision) throw new Error('Expected supervisor guidance');
  expect(supervision.startup.start).toContain('--role steward');
  expect(supervision.findings.command).toContain('--role steward');
  expect(supervision.findings.discovery).toMatch(/configured board and finding inventory/);
  expect(supervision.closedLoop.checklist).toMatch(/sent.*consumed.*effective/);
  expect(supervision.closedLoop.effect).toMatch(/sent.*consumed.*effective/);
  expect(supervision.startup.tick).toMatch(/reuse a fresh board/);
  expect(supervision.findings.lifecycle).toMatch(/24-hour.*runtime verification evidence.*quiet day/);
  expect(JSON.stringify(context.supervision)).not.toContain('#147');
});

it('retains universal product and legacy compatibility facts', () => {
  expect(repositoryAlias('https://github.com/maddevsio/project-24-7/issues/1')).toBe('https://github.com/maddevsio/i247/issues/1');
  const context = readStartupBriefing(startupContext(consumerConfig(), 'builder', 'consumer', consumerConfigPath));
  expect(context.runtime).toContain("'i247'");
  expect(context.prReadiness?.protocol).toBe('https://github.com/maddevsio/i247/blob/main/docs/worker-protocol.md');
});

it('keeps static issue sections and default supervisor/coordinator startup local', async () => {
  const fixture = scopedConfigFile();
  const config = configDocumentSchema.parse(parse(readFileSync(fixture.path, 'utf8')));
  config.operational = { driver: 'github-variables' };
  config.capacity = { throttle: { providers: {}, github: {} } };
  config.sensors = { live: { enabled: true, at: ['briefing'], audience: ['supervisor', 'coordinator'], thresholds: [] } };
  config.operatingRules = [{ id: 'bounded-expiry', text: 'Retain rule until observed closed.', appliesTo: ['supervisor', 'coordinator'], until: 'outside/notetaker#7', source: 'owner-approved fixture' }];
  writeFileSync(fixture.path, stringify(config));
  const measurements: { role: string; section: string; characters: number; lines: number; githubCalls: number }[] = [];
  for (const role of ['supervisor', 'coordinator']) {
    for (const section of ['', 'project', 'runtime', 'next', 'validation', 'commands', 'roleContext', 'operatingRules']) {
      let stdout = '';
      await runCli(['briefing', '--config', fixture.path, '--role', role, '--issue', '773',
        ...(section ? ['--section', section, '--format', 'json'] : [])], text => { stdout += text; });
      expect(githubExec).not.toHaveBeenCalled();
      if (section === 'operatingRules') expect(JSON.parse(stdout) as unknown).toHaveProperty(['0', 'state'], 'unknown');
      if (!section) {
        expect(stdout.indexOf('next:')).toBeLessThan(stdout.indexOf('scheduling:'));
        expect(stdout).toContain(`briefing: ${role}`);
        expect(stdout).toMatch(/next: (?!see)/);
      }
      measurements.push({ role, section: section || 'default', characters: stdout.length, lines: stdout.trimEnd().split('\n').length, githubCalls: vi.mocked(githubExec).mock.calls.length });
    }
  }
  console.info('briefing local measurements', JSON.stringify(measurements));
});

it('reads supervision handover when another standalone role is the entrypoint', () => {
  const config = consumerConfig();
  config.topology.entrypoint = 'dispatcher';
  const context = readStartupBriefing(startupContext(config, 'steward', 'consumer', consumerConfigPath));
  expect(context.nextCommand).toContain('handover read --role steward --session <actual-T3-thread-id>');
  expect(context.nextCommand).not.toContain(' start');
});
