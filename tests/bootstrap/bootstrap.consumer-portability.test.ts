import { expect, it } from 'vitest';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails } from '../../src/bootstrap/render-briefing.js';
import { repositoryAlias } from '../../src/github/repository-alias.js';
import { consumerConfig, consumerConfigPath } from '../fixtures/config-fixture.js';

const roles = ['steward', 'dispatcher', 'builder', 'auditor', 'validator'];

function expectSelectedProjectFacts(source: string) {
  const context = JSON.parse(source);
  expect(context.project).toMatchObject({ id: 'consumer', root: '/tmp/consumer' });
  expect(context.project.context).toEqual({ entry: 'PRODUCT.md', directory: 'handbook', product: 'PRODUCT.md', architecture: 'handbook/architecture.md', reference: 'handbook/interfaces.md' });
  expect(context.role).toEqual(expect.any(String));
  expect(context.runtime).toContain(`--project 'consumer' --config '${consumerConfigPath}'`);
  expect(context.validation.identity).toContain(`--role ${context.role}`);
  expect(context.next).toContain("--project 'consumer'");
  expect(source).not.toMatch(/#147|#148/);
  expect(source).not.toContain('maddevsio/i247/issues');
  expect(source).not.toContain("--project 'i247'");
  expect(source).not.toContain('--role supervisor');
  expect(source).not.toMatch(/(^|[\s(])docs\/[a-z-]+\.md/);
  for (const match of source.match(/maddevsio\/i247[^"\\\s]*/g) ?? []) {
    expect(match).toMatch(/^maddevsio\/i247\/blob\/main\/docs\//);
  }
}

it('renders an unrelated consumer startup from its renamed roles, topology and context', () => {
  const config = consumerConfig();
  for (const role of roles) {
    const source = startupContext(config, role, 'consumer', consumerConfigPath);
    expect(JSON.parse(source).role).toBe(role);
    expectSelectedProjectFacts(source);
  }
  const text = renderBriefingDetails(startupContext(config, 'steward', 'consumer', consumerConfigPath));
  expect(text).toContain('briefing · steward · consumer');
  expect(text).toContain(`--project 'consumer' --config '${consumerConfigPath}'`);
  expect(text).toContain('https://github.com/maddevsio/i247/blob/main/docs/');
});

it('uses the configured supervision role and finding discovery while preserving #722 behavior', () => {
  const context = JSON.parse(startupContext(consumerConfig(), 'steward', 'consumer', consumerConfigPath));
  expect(context.supervision.startup.start).toContain('--role steward');
  expect(context.supervision.coldStart.review).toContain('--role steward');
  expect(context.supervision.findings.command).toContain('--role steward');
  expect(context.supervision.findings.discovery).toMatch(/configured board and finding inventory/);
  expect(context.supervision.closedLoop.checklist).toMatch(/sent.*consumed.*effective/);
  expect(context.supervision.closedLoop.effect).toMatch(/sent.*consumed.*effective/);
  expect(context.supervision.startup.tick).toMatch(/reuse a fresh board/);
  expect(context.supervision.findings.lifecycle).toMatch(/24-hour.*Legacy.*do not change closure code/);
  expect(JSON.stringify(context.supervision)).not.toContain('#147');
});

it('retains universal product and legacy compatibility facts', () => {
  expect(repositoryAlias('https://github.com/maddevsio/project-24-7/issues/1')).toBe('https://github.com/maddevsio/i247/issues/1');
  const context = JSON.parse(startupContext(consumerConfig(), 'builder', 'consumer', consumerConfigPath));
  expect(context.runtime).toContain("'i247'");
  expect(context.prReadiness.protocol).toBe('https://github.com/maddevsio/i247/blob/main/docs/worker-protocol.md');
});
