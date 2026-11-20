import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { adoptionReport } from '../../../src/config/state/config-adoption.js';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { scheduleStatus } from '../../../src/schedules/schedule-observations.js';
import { applicationScenario } from '../../fixtures/configuration/config-application.js';
import { mainOutput } from '../../fixtures/input/main-output.js';

it('prints config health and adoption at the CLI boundary and retains the JSON and refusal contracts', async () => {
  const s = applicationScenario(), run = mainOutput();
  const status = (format: string) => run('config', 'status', '--config', s.file, '--format', format);
  const config = readTrackedConfig(s.file);
  const path = s.config.state.directory + '/state.json';
  for (const [corrupt, state] of [
    [false, 'available'],
    [true, 'unavailable; preserve originals and use state check/restore/import'],
  ] as const) {
    if (corrupt) writeFileSync(path, '{broken');
    const text = await status('text');
    expect(text).toMatchObject({ exit: 0, stdout: asymmetric.stringContaining(`Config status: installation state ${state}\n`) });
    expect(text.stdout).toContain('cli: unknown · next-invocation');
    const json = await status('json');
    expect(json.exit).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({ ...adoptionReport(config), schedules: scheduleStatus(config) });
  }
  expect(readFileSync(path, 'utf8')).toBe('{broken');

  writeFileSync(s.file, readFileSync(s.file, 'utf8').replace(/^id: example$/m, 'id: 123'));
  const refusal = await status('text');
  expect(refusal).toMatchObject({ exit: 2, stdout: '', stderr: asymmetric.stringContaining('refused: id:') });
  expect(await status('json')).toEqual(refusal);
});

it('reports all non-delivery config apply outcomes and keeps the structured results', async () => {
  const s = applicationScenario(), run = mainOutput();
  const apply = (key: string, format: string) => run('config', 'apply', '--config', s.file, '--role', 'coordinator', '--session', 'fixture', '--key', key, '--format', format);
  for (const [key, status, detail] of [
    ['capacity.secret', 'unknown', 'Unknown configuration field'],
    ['scheduling.command', 'pending', 'Schedule loop restart required.'],
    ['topology', 'unknown', 'Session replacement requires owner verification.'],
    ['state.directory', 'pending', 'Installation migration required.'],
    ['state.maxAreaBytes', 'ready-for-next-invocation', 'New CLI invocations load validated desired configuration.'],
  ]) {
    const result = await apply(key, 'text');
    expect(result).toMatchObject({ exit: 0, stdout: asymmetric.stringContaining(`Config apply: ${key} · ${status}\n`) });
    expect(result.stdout).toContain(detail);
    expect(result.stdout).not.toContain('fake-t3');
    const json = await apply(key, 'json');
    expect(json.exit).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual(s.apply(['--key', key]));
  }
});
