import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { changeLocalFinding } from '../../src/findings/local-service.js';
import { localRecords } from '../../src/findings/local-store.js';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';

function scenario() {
  const s = stoppedInstallation();
  s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, JSON.stringify(s.config));
  const finding = changeLocalFinding(s.config, { operation: 'create', class: 'race', title: 'Lost update', role: 'coordinator', session: 'actual' }, 'Observed failure', Date.now());
  const observation = changeLocalFinding(s.config, { operation: 'observe', 'finding-ids': finding.id, role: 'coordinator', session: 'actual' }, 'Unclassified evidence', Date.now());
  const run = (command: string, ...flags: string[]) => {
    let output = '';
    runCli(['state', command, '--config', s.file, '--project', s.config.id, '--role', 'coordinator', '--session', 'actual', '--format', 'json', ...flags], text => { output += text; });
    return JSON.parse(output);
  };
  return { ...s, finding, observation, run };
}

it('checks both registered schemas and preserves unresolved findings, observations and STOP during cleanup', () => {
  const s = scenario(), before = s.store.read();
  expect(s.run('check')).toMatchObject({ valid: true, bytes: { findings: expect.any(Number), observations: expect.any(Number) } });
  expect(s.run('clean', '--apply').removed).toEqual([]);
  expect(localRecords(s.config)).toMatchObject({ findings: [s.finding], observations: [s.observation] });
  expect(s.store.read()).toEqual(before);
  writeFileSync(join(s.store.directory, 'observations', `${s.observation.id}.json`), '{}');
  expect(s.run('status').violations).toContain(`malformed: observations/${s.observation.id}.json`);
});

it('preserves entity contents in explicit reset snapshots and restores them through the existing CLI', () => {
  const s = scenario();
  const snapshot = s.run('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply').snapshot;
  expect(s.run('restore', '--value', snapshot).files).toContain(`findings/${s.finding.id}.json`);
  expect(s.run('restore', '--value', snapshot, '--apply').restored).toBe('core');
  expect(localRecords(s.config)).toMatchObject({ findings: [s.finding], observations: [s.observation] });
  expect(s.store.read()?.stop).toEqual({ active: true, source: 'OWNER STOP' });
});

it('relocates the registered entity areas with the existing stopped-installation contract', () => {
  const s = scenario(), target = join(s.temp.path, 'relocated');
  expect(s.run('relocate', '--value', target, '--text', 'move:consumer', '--apply')).toMatchObject({ applied: true, directory: target });
  expect(s.run('check').valid).toBe(true);
  expect(JSON.parse(readFileSync(join(target, 'findings', `${s.finding.id}.json`), 'utf8'))).toEqual(s.finding);
  expect(JSON.parse(readFileSync(join(target, 'observations', `${s.observation.id}.json`), 'utf8'))).toEqual(s.observation);
});
