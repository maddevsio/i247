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
  const scratch = await files.mkdtemp(paths.join(os.tmpdir(), 'npm-content-scenarios-'));
  const project = paths.join(scratch, 'project');
  const staging = paths.join(scratch, 'registry-package');
  await files.mkdir(paths.join(staging, 'package'), { recursive: true });
  await files.mkdir(project);
  // Execute the shipped dependency-free install adapter inside the isolated consumer.
  await files.mkdir(paths.join(project, 'src'));
  for (const name of ['ci-runner-main', 'ci-runner', 'ci-identity', 'check-result', 'check-execution']) {
    await files.copyFile(`src/${name}.ts`, paths.join(project, `src/${name}.ts`));
  }
  await files.copyFile('Makefile', paths.join(project, 'Makefile'));
  await files.mkdir(paths.join(project, 'scripts'));
  await files.copyFile('scripts/check-prerequisites.sh', paths.join(project, 'scripts/check-prerequisites.sh'));
  const bin = paths.join(project, 'bin');
  await files.mkdir(bin);
  await files.writeFile(paths.join(bin, 'gh'), '#!/bin/sh\nif [ "$1" = --version ]; then echo gh version 2.45.0; fi\n', { mode: 0o755 });
  const check = JSON.parse(await files.readFile('package.json', 'utf8')).scripts.check as string;
  await files.writeFile(paths.join(staging, 'package/package.json'), JSON.stringify({ name: 'cache-probe', version: '1.0.0', main: 'index.js' }));
  await files.writeFile(paths.join(staging, 'package/index.js'), 'module.exports = 42;\n');
  const tar = paths.join(scratch, 'package.tgz');
  await execute('tar', ['-czf', tar, '-C', staging, 'package']);
  const bytes = await files.readFile(tar);
  const digest = createHash('sha512').update(bytes).digest();
  let downloads = 0;
  const registry = createServer((request, response) => {
    if (request.url === '/package.tgz') {
      downloads++;
      response.end(bytes);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>(resolve => registry.listen(0, '127.0.0.1', resolve));
  const address = registry.address() as { port: number };
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_SHA: 'c'.repeat(40), GITHUB_RUN_ID: 'cache-fixture', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF_NAME: 'probe', GITHUB_REPOSITORY: 'fixture/cache-probe', CANDIDATE_PR: '', HOME: scratch, RUNNER_TEMP: scratch, RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64',
    GITHUB_REPOSITORY_ID: 'fixture', GITHUB_REF: 'refs/heads/probe', GITHUB_OUTPUT: paths.join(scratch, 'outputs'),
    NPM_CONFIG_REGISTRY: `http://127.0.0.1:${address.port}` };
  const shell = (script: string, extra = {}) => execute('bash', ['-c', script], { cwd: project, env: { ...env, ...extra }, timeout: 30000 });
  let selected: Record<string, string>;
  const timings: { scenario: string; duration_ms: number; tarball_downloads: number }[] = [];
  const select = async () => {
    await files.writeFile(env.GITHUB_OUTPUT, '');
    await shell(command('Select untrusted local npm content'));
    selected = Object.fromEntries((await files.readFile(env.GITHUB_OUTPUT, 'utf8')).trim().split('\n').map(line => line.split('=')));
    return selected.hint;
  };
  const install = async (scenario: string) => {
    const started = performance.now();
    await shell(command('Install locked dependencies'), { CACHE_ROOT: selected.root, CACHE_KEY: selected.key, LOCK_HASH: selected.lock, GITHUB_RUN_ATTEMPT: String(timings.length + 1) });
    expect((await files.readFile(paths.join(project, 'node_modules/cache-probe/index.js'), 'utf8')).trim()).toBe('module.exports = 42;');
    expect(await files.readFile(paths.join(selected.root, 'install-complete'), 'utf8')).toBe(`${selected.key}\n`);
    timings.push({ scenario, duration_ms: Math.round(performance.now() - started), tarball_downloads: downloads });
  };
  const manifest = { name: 'cache-consumer', version: '1.0.0', scripts: { check }, dependencies: { 'cache-probe': '1.0.0' } };
  const lock = { name: manifest.name, version: manifest.version, lockfileVersion: 3, packages: {
    '': manifest, 'node_modules/cache-probe': { version: '1.0.0', resolved: `${env.NPM_CONFIG_REGISTRY}/package.tgz`, integrity: `sha512-${digest.toString('base64')}` },
  } };
  const writeManifest = () => files.writeFile(paths.join(project, 'package.json'), JSON.stringify(manifest));
  try {
    await writeManifest();
    await files.writeFile(paths.join(project, 'package-lock.json'), JSON.stringify(lock));
    expect(await select()).toBe('false');
    await install('cold-archive-miss-registry');
    expect(downloads).toBe(1);
    expect(await select()).toBe('true');
    await files.writeFile(paths.join(project, 'node_modules/cache-probe/index.js'), 'stale node_modules');
    await install('warm-hint-still-reinstalls');
    expect(downloads).toBe(1);
    const backup = paths.join(scratch, 'archive');
    await shell(command('Stage content backup after gates'), { CACHE_ROOT: selected!.root, CACHE_STAGE: selected!.stage });
    await files.cp(paths.join(selected!.stage, '_cacache'), backup, { recursive: true });
    const hex = digest.toString('hex');
    const content = paths.join(selected!.root, '_cacache/content-v2/sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
    await files.rm(content);
    expect(await select()).toBe('true');
    await install('missing-content-registry-refetch');
    expect(downloads).toBe(2);
    await files.writeFile(content, 'corrupt content');
    await select();
    await install('corrupt-content-integrity-refetch');
    expect(downloads).toBeGreaterThan(2);
    await files.rm(paths.join(selected!.root, '_cacache/index-v5'), { recursive: true });
    expect(await select()).toBe('false');
    await install('partial-index');
    await files.rm(selected!.root, { recursive: true });
    expect(await select()).toBe('false');
    await files.cp(backup, paths.join(selected!.stage, '_cacache'), { recursive: true });
    await shell(command('Import restored content'), { CACHE_ROOT: selected!.root, CACHE_STAGE: selected!.stage });
    const beforeArchiveInstall = downloads;
    await install('cold-restored-archive');
    expect(downloads).toBe(beforeArchiveInstall);
    const previousKey = selected!.key;
    lock.version = '1.0.1';
    await files.writeFile(paths.join(project, 'package-lock.json'), JSON.stringify(lock));
    expect(await select()).toBe('false');
    expect(selected!.key).not.toBe(previousKey);
    await install('changed-lock');
    env.RUNNER_ARCH = 'ARM64';
    expect(await select()).toBe('false');
    env.RUNNER_ARCH = 'X64';
    expect(await select()).toBe('true');
    manifest.dependencies['cache-probe'] = '2.0.0';
    await writeManifest();
    await expect(shell(command('Install locked dependencies'), { CACHE_ROOT: selected!.root, CACHE_KEY: selected!.key, LOCK_HASH: selected!.lock })).rejects.toMatchObject({ code: 2 });
    const failed = JSON.parse(await files.readFile(paths.join(scratch, 'ci-result.json'), 'utf8'));
    expect(failed.stages).toMatchObject([{ name: 'install', status: 'failed' }]);
    await expect(files.readFile(paths.join(selected!.root, 'install-complete'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await select()).toBe('false');
    env.GITHUB_REF = 'refs/pull/18/merge';
    expect(await select()).toBe('false');
    expect(steps.find(step => step.uses === 'actions/cache/restore@v4')?.if).toBe("steps.local.outputs.hint != 'true'");
    expect(steps.find(step => step.uses === 'actions/cache/save@v4')?.with?.path).toContain('_cacache');
    await files.mkdir('dist', { recursive: true });
    await files.writeFile('dist/npm-cache-scenarios.json', JSON.stringify({ source: 'real npm ci; loopback registry; local archive copy, not GitHub cloud', node: process.version, timings }, null, 2));
  } finally {
    await new Promise<void>((resolve, reject) => registry.close(error => error ? reject(error) : resolve()));
    await files.rm(scratch, { recursive: true, force: true });
  }
}, 120000);
