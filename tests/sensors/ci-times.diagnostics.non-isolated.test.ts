import { execFileSync } from 'node:child_process';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as api from '../../src/ci/ci-api.js';
import * as artifacts from '../../src/ci/ci-brief.js';
import { sense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';

it('reports the actual bounded CI reader with no configured source as unknown', () => {
  const { config, file } = stateInstallation();
  delete config.githubReadiness!.ciSource;
  writeFileSync(file, JSON.stringify(config));
  const output: unknown = JSON.parse(execFileSync(process.execPath, [
    'dist/main.js', 'sense', '--sensor', 'ci-times', '--config', file, '--diagnostics', '--format', 'json', '--quiet',
  ], { encoding: 'utf8', timeout: 10000 }));
  expect(output).toMatchObject({
    sensors: [{ data: { run: null, steps: null, slowestTests: null, maxStepMs: null, maxTestMs: null, candidate: null, main: null } }],
    diagnostics: [{ id: 'ci-times', outcome: 'unknown', reason: 'CI source not configured.', actNow: null,
      github: { rest: 0, graphql: 0, writes: 0, points: 0 } }],
  });
}, 15000);

it('classifies absent, partial and complete timings from the actual CI reader', async () => {
  const config = configuration();
  const { run } = nativeCiEvidence();
  const batch = { ...run, head_branch: `i247/batch/${run.head_sha}` };
  const apiRead = vi.spyOn(api, 'ciApi').mockImplementation(path => path.includes('/runs?')
    ? { workflow_runs: [batch] } : { jobs: [{ steps: [{ name: 'Verify candidate identity' }] }] });
  const check = vi.spyOn(artifacts, 'readCheckArtifact').mockReturnValue(null);
  const tests = vi.spyOn(artifacts, 'readCiArtifact').mockReturnValue(null);
  const diagnostics = vi.fn();
  const observe = () => sense(config, config.id, 'ci-times', undefined, { inline: true, diagnostics });
  try {
    await observe();
    expect(diagnostics).toHaveBeenLastCalledWith(expect.objectContaining({
      outcome: 'unknown', reason: 'No candidate or main CI timing evidence is available.',
    }));
    check.mockReturnValue({ version: 1, sha: run.head_sha, run: String(run.id), attempt: String(run.run_attempt),
      ref: 'main', pr: '', expected_stages: [], links: [],
      stages: [{ name: 'tests', status: 'passed', duration_ms: 1500, diagnostic: null, metrics: {} }] });
    await observe();
    expect(diagnostics).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'partial' }));
    tests.mockImplementation((_repo, _run, _name, _file, parse) => parse({
      final: true, files: [{ file: 'fixture.ts', duration_ms: 0 }],
    }));
    await observe();
    expect(diagnostics).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'ok', reason: null }));
    delete config.githubReadiness!.ciSource;
    await observe();
    expect(diagnostics).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'unknown', reason: 'CI source not configured.' }));
  } finally { apiRead.mockRestore(); check.mockRestore(); tests.mockRestore(); }
});

it('keeps an explicitly configured command sensor’s own evidence and unknown request costs', async () => {
  const config = configuration();
  const response = { status: 'partial', reason: 'Source reports one result' };
  config.sensors = { 'ci-times': sensorConfigSchema.parse({
    command: [process.execPath, '-e', `process.stdout.write(${JSON.stringify(JSON.stringify(response))})`],
  }) };
  const diagnostics = vi.fn();
  await sense(config, config.id, 'ci-times', undefined, { inline: true, diagnostics });
  expect(diagnostics).toHaveBeenCalledWith(expect.objectContaining({
    outcome: 'partial', reason: response.reason, github: { rest: 'unknown', graphql: 'unknown', writes: 'unknown', points: 'unknown' },
  }));
});
