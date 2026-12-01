import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import * as files from 'node:fs/promises';
import * as os from 'node:os';
import * as paths from 'node:path';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

const execute = promisify(execFile);
const workflow = parse(await files.readFile('.github/workflows/check.yml', 'utf8')) as {
  jobs: { check: { steps: { name?: string; run?: string; if?: string; uses?: string; with?: Record<string, string> }[] } };
};
const steps = workflow.jobs.check.steps;
const command = (name: string) => steps.find(step => step.name === name)!.run!;

it('executes the shipped cache scripts with real locked npm installs, refetch and failed-install invalidation', async () => {
  const scenario = await createCacheScenario();
  const { scratch, project, registry, env, shell, lock, timings, digest, writeManifest, select, install, scenarioState } = scenario;

  try {
    await writeManifest();
    await files.writeFile(paths.join(project, 'package-lock.json'), JSON.stringify(lock));
    expect(await select()).toBe('false');
    await install('cold-archive-miss-registry');
    expect(scenarioState.downloads).toBe(1);
    expect(await select()).toBe('true');
    await verifyLegacyCache(scenario);
    await files.writeFile(paths.join(project, 'node_modules/cache-probe/index.js'), 'stale node_modules');
    await install('warm-hint-still-reinstalls');
    expect(scenarioState.downloads).toBe(1);
    const backup = paths.join(scratch, 'archive');
    await shell(command('Stage content backup after gates'), { CACHE_ROOT: scenarioState.selected!.root, CACHE_STAGE: scenarioState.selected!.stage });
    await files.cp(paths.join(scenarioState.selected!.stage, '_cacache'), backup, { recursive: true });
    const hex = digest.toString('hex');
    const content = paths.join(scenarioState.selected!.root, '_cacache/content-v2/sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
    await files.rm(content);
    expect(await select()).toBe('true');
    await install('missing-content-registry-refetch');
    expect(scenarioState.downloads).toBe(2);
    await files.writeFile(content, 'corrupt content');
    await select();
    await install('corrupt-content-integrity-refetch');
    expect(scenarioState.downloads).toBeGreaterThan(2);
    await files.rm(paths.join(scenarioState.selected!.root, '_cacache/index-v5'), { recursive: true });
    expect(await select()).toBe('false');
    await install('partial-index');
    await files.rm(scenarioState.selected!.root, { recursive: true });
    expect(await select()).toBe('false');
    await files.cp(backup, paths.join(scenarioState.selected!.stage, '_cacache'), { recursive: true });
    await shell(command('Import restored content'), { CACHE_ROOT: scenarioState.selected!.root, CACHE_STAGE: scenarioState.selected!.stage });
    const beforeArchiveInstall = scenarioState.downloads;
    await install('cold-restored-archive');
    expect(scenarioState.downloads).toBe(beforeArchiveInstall);
    const previousKey = scenarioState.selected!.key;
    lock.version = '1.0.1';
    await files.writeFile(paths.join(project, 'package-lock.json'), JSON.stringify(lock));
    expect(await select()).toBe('false');
    expect(scenarioState.selected!.key).not.toBe(previousKey);
    await install('changed-lock');
    env.RUNNER_ARCH = 'ARM64';
    expect(await select()).toBe('false');
    env.RUNNER_ARCH = 'X64';
    expect(await select()).toBe('true');
    await verifyFailedInstall(scenario);
    env.GITHUB_REF = 'refs/pull/18/merge';
    expect(await select()).toBe('false');
    expect(steps.find(step => step.uses === 'actions/cache/restore@v4')?.if).toBe("steps.delivered.outputs.shortpass != 'true' && (steps.local.outputs.hint != 'true')");
    expect(steps.find(step => step.uses === 'actions/cache/save@v4')?.with?.path).toContain('_cacache');
    await files.mkdir('dist', { recursive: true });
    await files.writeFile('dist/npm-cache-scenarios.json', JSON.stringify({ source: 'real npm ci; loopback registry; local archive copy, not GitHub cloud', node: process.version, timings }, null, 2));
  } finally {
    await new Promise<void>((resolve, reject) => registry.close(error => error ? reject(error) : resolve()));
    await files.rm(scratch, { recursive: true, force: true });
  }
}, 120000);

async function seedCacheProject(scratch: string) {

  const project = paths.join(scratch, 'project');

  const staging = paths.join(scratch, 'registry-package');

  await files.mkdir(paths.join(staging, 'package'), { recursive: true });

  await files.mkdir(project);

  // Execute the shipped dependency-free install adapter inside the isolated consumer.
  await files.mkdir(paths.join(project, 'src'));
  for (const directory of ['cli', 'runtime', 'github', 'ci', 'quality', 'platform', 'model', 'output']) await files.mkdir(paths.join(project, 'src', directory));

  for (const name of ['ci/ci-runner-main', 'ci/ci-runner', 'ci/ci-identity', 'ci/ci-merge-identity', 'ci/ci-plan', 'ci/ci-plan-paths', 'ci/ci-plan-evidence', 'quality/check-result', 'quality/check-result-parse', 'quality/check-markdown', 'quality/check-execution', 'quality/ansi-color', 'model/git-identity', 'output/json']) {
    await files.copyFile(`src/${name}.ts`, paths.join(project, `src/${name}.ts`));
  }

  for (const name of ['platform/command-progress-context', 'platform/command-progress-wait', 'platform/command-progress', 'platform/progress-wait', 'github/github-auth-main', 'github/github-native', 'github/github-accounting', 'github/github-request', 'github/github-limits', 'github/github-limits-state', 'platform/storage-path', 'github/github-limits-policy', 'github/github-limit-response', 'github/github-limit-error', 'model/verb-refusal', 'model/time-units', 'model/byte-units', 'github/transport-limits', 'platform/node-lock']) {
    await files.copyFile(`src/${name}.ts`, paths.join(project, `src/${name}.ts`));
  }
  await files.copyFile('Makefile', paths.join(project, 'Makefile'));

  await files.mkdir(paths.join(project, 'scripts/build'), { recursive: true });
  await files.copyFile('scripts/build/launcher-state.mjs', paths.join(project, 'scripts/build/launcher-state.mjs'));

  await files.copyFile('scripts/check-prerequisites.sh', paths.join(project, 'scripts/check-prerequisites.sh'));

  const bin = paths.join(project, 'bin');

  await files.mkdir(bin);

  await files.writeFile(paths.join(bin, 'gh'), '#!/bin/sh\nif [ "$1" = --version ]; then echo gh version 2.45.0; fi\n', { mode: 0o755 });

  const { default: repositoryPackage } = await import('../../package.json', { with: { type: 'json' } });
  const check = repositoryPackage.scripts.check;

  await files.writeFile(paths.join(staging, 'package/package.json'), JSON.stringify({ name: 'cache-probe', version: '1.0.0', main: 'index.js' }));

  await files.writeFile(paths.join(staging, 'package/index.js'), 'module.exports = 42;\n');

  const tar = paths.join(scratch, 'package.tgz');

  await execute('tar', ['-czf', tar, '-C', staging, 'package']);

  const bytes = await files.readFile(tar);

  const digest = createHash('sha512').update(bytes).digest();
  return { project, bin, bytes, digest, check };
}

async function createCacheScenario() {

  const scratch = await files.mkdtemp(paths.join(os.tmpdir(), 'npm-content-scenarios-'));
  const { project, bin, bytes, digest, check } = await seedCacheProject(scratch);
  const scenarioState = {} as { downloads: number; selected: Record<string, string> };
  scenarioState.downloads = 0;

  const registry = createServer((request, response) => {
    if (request.url === '/package.tgz') {
      scenarioState.downloads++;
      response.end(bytes);
    } else {
      response.writeHead(404).end();
    }
  });

  await new Promise<void>(resolve => registry.listen(0, '127.0.0.1', resolve));

  const address = registry.address() as { port: number };

  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GITHUB_'))),
    PATH: `${bin}:${process.env.PATH}`, EXPECTED_MERGE: '', EXPECTED_BASE: '', GITHUB_EVENT_NAME: 'push', GITHUB_SHA: 'c'.repeat(40), GITHUB_RUN_ID: 'cache-fixture', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF_NAME: 'probe', GITHUB_REPOSITORY: 'fixture/cache-probe', CANDIDATE_PR: '', HOME: scratch, RUNNER_TEMP: scratch, RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64',
    GITHUB_REPOSITORY_ID: 'fixture', GITHUB_REF: 'refs/heads/probe', GITHUB_OUTPUT: paths.join(scratch, 'outputs'),
    NPM_CONFIG_REGISTRY: `http://127.0.0.1:${address.port}` };

  const shell = (script: string, extra = {}) => execute('bash', ['-c', script], { cwd: project, env: { ...env, ...extra }, timeout: 30000 });


  const timings: { scenario: string; duration_ms: number; tarball_downloads: number }[] = [];

  const select = async () => {
    await files.writeFile(env.GITHUB_OUTPUT, '');
    await shell(command('Select untrusted local npm content'));
    scenarioState.selected = Object.fromEntries((await files.readFile(env.GITHUB_OUTPUT, 'utf8')).trim().split('\n').map(line => {
      const [key, value] = line.split('=');
      return [key, value] as const;
    }));
    return scenarioState.selected.hint;
  };

  const install = async (scenario: string) => {
    const started = performance.now();
    await shell(command('Install locked dependencies'), { CACHE_ROOT: scenarioState.selected.root, CACHE_KEY: scenarioState.selected.key, LOCK_HASH: scenarioState.selected.lock, GITHUB_RUN_ATTEMPT: String(timings.length + 1) });
    expect((await files.readFile(paths.join(project, 'node_modules/cache-probe/index.js'), 'utf8')).trim()).toBe('module.exports = 42;');
    expect(await files.readFile(paths.join(scenarioState.selected.root, 'install-complete'), 'utf8')).toBe(`${scenarioState.selected.key}\n`);
    const dependencyHash = createHash('sha256').update(await files.readFile(paths.join(project, 'package-lock.json'))).digest('hex');
    expect(JSON.parse(await files.readFile(paths.join(project, '.state/dependencies-installed.json'), 'utf8'))).toBe(dependencyHash);
    timings.push({ scenario, duration_ms: Math.round(performance.now() - started), tarball_downloads: scenarioState.downloads });
  };

  const manifest = { name: 'cache-consumer', version: '1.0.0', scripts: { check }, dependencies: { 'cache-probe': '1.0.0' } };

  const lock = { name: manifest.name, version: manifest.version, lockfileVersion: 3, packages: {
    '': manifest, 'node_modules/cache-probe': { version: '1.0.0', resolved: `${env.NPM_CONFIG_REGISTRY}/package.tgz`, integrity: `sha512-${digest.toString('base64')}` },
  } };

  const writeManifest = () => files.writeFile(paths.join(project, 'package.json'), JSON.stringify(manifest));
  return { scratch, project, registry, env, shell, manifest, lock, timings, digest, writeManifest, select, install, scenarioState };
}

async function verifyFailedInstall(scenario: Awaited<ReturnType<typeof createCacheScenario>>) {
  const { manifest, writeManifest, shell, scenarioState, scratch, project, select } = scenario;
  manifest.dependencies['cache-probe'] = '2.0.0';
  await writeManifest();
  await expect(shell(command('Install locked dependencies'), { CACHE_ROOT: scenarioState.selected!.root, CACHE_KEY: scenarioState.selected!.key, LOCK_HASH: scenarioState.selected!.lock })).rejects.toMatchObject({ code: 2 });
  const failed: unknown = JSON.parse(await files.readFile(paths.join(scratch, 'ci-result.json'), 'utf8'));
  expect(failed).toMatchObject({ stages: [{ name: 'install', status: 'failed' }] });
  await expect(files.readFile(paths.join(scenarioState.selected!.root, 'install-complete'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(files.readFile(paths.join(project, '.state/dependencies-installed.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await select()).toBe('false');
}

async function verifyLegacyCache(scenario: Awaited<ReturnType<typeof createCacheScenario>>) {
  await files.rename(paths.join(scenario.scratch, '.cache/i247'), paths.join(scenario.scratch, '.cache/project-24-7'));
  expect(await scenario.select()).toBe('true');
  expect(scenario.scenarioState.selected!.root).toContain('/project-24-7/');
}
