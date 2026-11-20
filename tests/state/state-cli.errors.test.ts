import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { expect, it, onTestFinished } from 'vitest';
import { resetReceipt, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runStateCli } from '../../src/state/state-cli.js';

function operator() {
  const s = stoppedInstallation(); s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, stringify(s.config));
  const invoke = (command: string, flags: string[] = [], writer = true): unknown => {
    let output = '';
    const context = cliInput(['state', command, '--config', s.file, '--format', 'json',
      ...(writer ? ['--role', 'coordinator', '--session', 'actual-operator'] : []), ...flags], text => { output += text; });
    runStateCli(context); return JSON.parse(output);
  };
  return { ...s, invoke };
}

it.each([
  ['refuses missing configuration, mismatched identity, unsupported commands and incomplete destructive arguments', (s: ReturnType<typeof operator>) => {
  expect(() => runStateCli(cliInput(['state', 'status'], () => {}))).toThrow('requires --config');
  const mismatched = cliInput(['state', 'status', '--config', s.file], () => {});
  mismatched.values.project = 'different-installation';
  expect(() => runStateCli(mismatched)).toThrow('identity mismatch');
  expect(() => s.invoke('unsupported')).toThrow('Unknown state');
  for (const command of ['bind', 'guard', 'resume', 'reconcile']) expect(() => s.invoke(command)).toThrow();
  expect(() => s.invoke('reconcile', ['--key', 'loan'])).toThrow();
  expect(() => s.invoke('reset', ['--apply'])).toThrow('selection');
  expect(() => s.invoke('reset', ['--key', 'all', '--apply'])).toThrow('Confirm');
  expect(() => s.invoke('relocate')).toThrow('ancestor');
  expect(() => s.invoke('restore', ['--apply'])).toThrow('snapshot-directory');
  expect(() => s.invoke('export')).toThrow('external file');
  }],
  ['renders normal text status and requires the operational actor before any mutation', (s: ReturnType<typeof operator>) => {
  let text = '';
  runStateCli(cliInput(['state', 'status', '--config', s.file], value => { text += value; }));
  expect(text).toContain('State status: OK · 1 file checked\n');
  for (const flags of [[], ['--role', 'coordinator']]) {
    const request = cliInput(['state', 'bind', '--config', s.file, '--key', 'audience', '--value', 'actual', '--text', 'Observed source', ...flags], () => {});
    expect(() => runStateCli(request)).toThrow();
  }
  }],
  ['rejects malformed receipt transport and receipt fields on other operations without changing state', (s: ReturnType<typeof operator>) => {
  const bind = ['--key', 'audience', '--value', 'actual-thread', '--text', 'Observed host receipt'];
  expect(() => s.invoke('bind', [...bind, '--placement', '{invalid'])).toThrow('Invalid placement receipt JSON');
  expect(() => s.invoke('bind', [...bind, '--placement', JSON.stringify({ kind: 'delegate', role: 'implementer' })])).toThrow('Invalid placement receipt');
  expect(() => s.invoke('status', ['--placement', '{}'], false)).toThrow('only by state bind');
  expect(() => s.invoke('bind', [...bind, '--placement', '{}'], false)).toThrow('Forbidden');
  }],
] as const)('%s; preserves the state file', (_name, check) => {
  const s = operator(), before = readFileSync(join(s.store.directory, 'state.json'), 'utf8');
  check(s);
  expect(readFileSync(join(s.store.directory, 'state.json'), 'utf8')).toBe(before);
});

it('exposes actual health failures, export and explicit guarded snapshot restore through the command surface', () => {
  const s = operator(), baseline = s.store.read()!;
  const prior = process.exitCode; onTestFinished(() => { process.exitCode = prior; });
  expect(s.invoke('check', [], false)).toHaveProperty('valid', true);
  const exported = join(s.temp.path, 'export.json');
  expect(s.invoke('export', ['--value', exported])).toHaveProperty('exported', exported);
  expect(readFileSync(exported, 'utf8')).toBe(readFileSync(join(s.store.directory, 'state.json'), 'utf8'));
  expect(() => s.invoke('export', ['--value', exported])).toThrow();
  const reset = resetReceipt.parse(s.invoke('reset', ['--key', 'all', '--value', 'destroy:consumer:all', '--apply']));
  writeFileSync(join(s.store.directory, 'state.json'), '{broken');
  expect(s.invoke('check', [], false)).toHaveProperty('valid', false);
  expect(process.exitCode).toBe(2);
  const evidence = join(s.temp.path, 'guard-observation.json');
  writeFileSync(evidence, JSON.stringify({ schemaVersion: 1, project: s.config.id, installation: baseline.installation.id,
    complete: true, source: 'Observed complete stopped inventory', observedAt: new Date().toISOString(), guards: baseline.guards }));
  expect(s.invoke('restore', ['--value', reset.snapshot, '--apply', '--text', evidence])).toHaveProperty('restored', 'core');
  expect(s.store.read()?.recovery.hold).toBe(true);
  expect(s.invoke('relocate', ['--value', join(s.temp.path, 'target')], false)).toMatchObject({ applied: false });
});
