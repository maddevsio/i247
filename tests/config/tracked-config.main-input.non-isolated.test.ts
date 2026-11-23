import { testConfigFile } from '../fixtures/config-file.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expectSingleRefusal, invokeMain } from '../fixtures/main-fixture.js';

import * as yaml from 'yaml';
import * as configFile from '../../src/config/tracked-config.js';

it.each(['task-assign', 'task-start', 'task-impl', 'task-release', 'task-ready', 'deliver'])('exposes %s schema help or refuses unavailable role without a stack trace', async command => {
  const result = await invokeMain(['--config', testConfigFile().path, '--role', 'implementer', 'command-help', command]);
  if (['task-assign', 'task-release', 'task-ready', 'deliver'].includes(command)) {
    expectSingleRefusal(result);
    expect(result.stderr).toContain('Command unavailable for configured role');
  } else {
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('parameters:');
  }
}, 35000);

it.each([
  ['effort', '', 'Too small'],
  ['effort', 7, 'expected string'],
  ['effort', null, 'expected string'],
  ['effort', false, 'expected string'],
  ['effort', [], 'expected string'],
  ['effort', {}, 'expected string'],
  ['options', [], 'expected record'],
  ['options', 'text', 'expected record'],
  ['options', 7, 'expected record'],
  ['options', null, 'expected record'],
  ['options', false, 'expected record'],
  ['unexpected', true, 'Unrecognized key'],
] as const)('refuses invalid profile %s=%j without a stack trace', async (field, value, diagnostic) => {
  const directory = temporaryDirectory('invalid-profile-');
  try {
    const config = configFile.readTrackedConfig('tests/fixtures/factory.yaml');
    const path = join(directory.path, 'config.yaml');
    writeFileSync(path, yaml.stringify({ ...config, profiles: { ...config.profiles, coordinator: { ...config.profiles.coordinator, [field]: value } } }));
    const result = await invokeMain(['--config', path, '--role', 'coordinator', '--format', 'json', 'briefing']);
    expectSingleRefusal(result);
    expect(result.stderr).toContain('refused: profiles.coordinator');
    expect(result.stderr).toContain(field);
    expect(result.stderr).toContain(diagnostic);
    expect(result.stderr).not.toContain('at ');
  } finally { directory.remove(); }
}, 35000);

it.each(['task-new', 'task-edit', 'task-start', 'task-status', 'briefing', 'ci-status', 'github-call', 'verify', 'board', 'capacity', 'handover', 'deliver-queue'])('refuses %s parameter and config errors through the entry function', async command => {
  const directory = temporaryDirectory('input-contract-');
  try {
    const invalid = join(directory.path, 'invalid.yaml');
    writeFileSync(invalid, 'projects: [');
    for (const flags of [[], ['--unknown'], ['--config', invalid, '--role', 'coordinator']]) {
      const result = await invokeMain([command, ...flags]);
      expectSingleRefusal(result);
      expect(result.stderr).toMatch(/^refused: /);
      expect(result.stderr).not.toContain('at runCli');
    }
  } finally { directory.remove(); }
}, 35000);

it.each(['heading', 'quality', 'header'] as const)('reports actionable task-new %s errors without a stack trace', async failure => {
  const directory = temporaryDirectory('template-contract-');
  try {
    const input = join(directory.path, 'task.md');
    const sections = '## Problem / goal\nGoal\n## In scope\nScope\n## Out of scope\nOther\n## Acceptance criteria\n- [ ] **AC-01** — Tests pass.';
    const inputs = {
      heading: sections.replace('## Out of scope', '## Start condition'),
      header: '| Wrong | Header |\n' + sections,
      quality: sections,
    };
    writeFileSync(input, inputs[failure]);
    const result = await invokeMain(['task-new', '--state', 'auto', '--config', testConfigFile().path, '--role', 'coordinator', '--session', 'test', '--title', 'Task', '--priority', 'medium', '--input-file', input, '--dry-run']);
    expectSingleRefusal(result);
    const diagnostics = {
      heading: 'found ## Start condition; expected order:',
      header: 'no header or preamble',
      quality: 'Final quality criterion must require make check and CI check green on the head SHA; independent review',
    };
    expect(result.stderr).toContain(diagnostics[failure]);
  } finally { directory.remove(); }
}, 35000);

it.each(['json', 'config'])('refuses invalid %s input with complete selectors through the entry function', async failure => {
  const directory = temporaryDirectory('review-input-');
  try {
    const input = join(directory.path, 'request.json');
    const missing = join(directory.path, 'missing.yaml');
    writeFileSync(input, '{"action":');
    const args = ['--config', failure === 'config' ? missing : testConfigFile().path, '--role', 'coordinator', '--session', 'test', '--input-file', input,
      ...(failure === 'config' ? ['task-new', '--state', 'auto', '--title', 'Task', '--dry-run'] : ['github-call', 'github.update'])];
    const result = await invokeMain([...args]);
    expectSingleRefusal(result);
    expect(result.stderr).toBe(failure === 'json'
      ? `refused: Invalid JSON input in ${input}; correct the file to contain valid JSON\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n`
      : `refused: $: Config file not found: ${missing}; set CONFIG to an existing configuration file; expected: An existing configuration file; example: "i247.yaml"\ngithub calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n`);
  } finally { directory.remove(); }
}, 35000);
