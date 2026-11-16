import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Unit } from '../../src/config/policy-unit.js';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { policyRegistry } from '../../src/config/policy-registry.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

it('config check refuses a conflicting registered claim and wrong parameter order, naming units', async () => {
  const directory = temporaryDirectory('policy-check-');
  const config = configuration();
  const file = `${directory.path}/config.yaml`;
  const previous = process.exitCode;
  const original = policyRegistry.find(unit => unit.id === 'steer-only-urgent')!;
  try {
    writeFileSync(file, stringify(config));
    const conflict: Unit = { ...original, id: 'conflicting-rule', claim: { scope: {}, action: 'steer-nonurgent', effect: 'required' } };
    policyRegistry.push(conflict);
    const output: string[] = [];
    await runCli(['config', 'check', '--config', file], text => output.push(text));
    expect(output.join('')).toContain('steer-only-urgent, conflicting-rule');
    expect(process.exitCode).toBe(2);
    policyRegistry.pop();
    config.projects.example.policies = { overrides: { 'bundle-small-tasks': { params: { minBundle: 8 } } } };
    writeFileSync(file, stringify(config));
    output.length = 0;
    await runCli(['config', 'check', '--config', file, '--format', 'json'], text => output.push(text));
    expect(JSON.parse(output.join('')).problems[0].problem).toContain('bundle-small-tasks: minBundle must be <= maxBundle');
  } finally {
    if (policyRegistry.at(-1)?.id === 'conflicting-rule') policyRegistry.pop();
    process.exitCode = previous;
    directory.remove();
  }
});

it('validates the real tracked factory configuration without network access', () => {
  expect(readTrackedConfig('config/i247.yaml').projects.i247).toBeDefined();
});
