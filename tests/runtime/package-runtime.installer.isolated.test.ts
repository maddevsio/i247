import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { runtimeCommand } from '../../src/runtime/activation.js';
import { updatePublishedPackage } from '../../src/runtime/published-package.js';
import { updatePackage, updatePackageFromSource } from '../../src/runtime/package-runtime.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('../../src/runtime/activation.js', { spy: true });
vi.mock('../../src/runtime/verified-runtime.js', { spy: true });
vi.mock('../../src/runtime/package-runtime.js', { spy: true });

const sha = 'f'.repeat(40);
const version = '0.2.0';
const installer = '#!/bin/bash';
const digest = createHash('sha256').update(installer).digest('hex');
let temp: ReturnType<typeof temporaryDirectory>;

beforeEach(() => { temp = temporaryDirectory('package-installer-'); });
afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks(); temp.remove(); });

test.each(['version', 'sha', 'unsupported', 'tampered', 'silent-failure', 'blank-failure', 'failed',
  'wrong-result', 'wrong-version', 'missing-version', 'missing-restart', 'bad-result'])(
  'observes the installer protocol for %s', async scenario => {
    const { runtimeCommand: releaseCommand } = await import('../../src/runtime/verified-runtime.js');
    const root = join(temp.path, 'runtime');
    const config = join(temp.path, 'i247.yaml');
    const transport = vi.mocked(releaseCommand).mockImplementation((command, args) => {
      if (command === 'bash') {
        expect(args.slice(1)).toEqual(['--protocol', '1', root, config, version, sha]);
        if (scenario === 'silent-failure') throw new Error('Installer preparation failed');
        if (scenario === 'blank-failure') throw new Error('Installer preparation failed', { cause: ' ' });
        if (scenario === 'failed') throw new Error('Installer exited', { cause: 'Installer preparation failed' });
        if (scenario === 'bad-result') return 'null';
        return JSON.stringify({ sha: scenario === 'wrong-result' ? 'e'.repeat(40) : sha,
          version: scenario === 'wrong-version' ? '0.3.0' : version,
          ...(scenario === 'missing-version' ? { version: undefined } : {}), restartRequired: scenario === 'missing-restart' ? undefined : true });
      }
      const url = args.at(-1)!;
      if (url.includes('/releases?')) {
        return JSON.stringify([{ tag_name: `v${version}`, draft: false, body: `Source SHA: ${sha}`,
          assets: ['i247.tgz', 'i247.tgz.sha256', 'release.json', 'install-i247.sh'].map(name => ({ name })) }]);
      }
      if (url.includes('/git/ref/')) return JSON.stringify({ object: { type: 'commit', sha } });
      if (url.endsWith('/release.json')) {
        return JSON.stringify({ sha, version, artifact: 'i247.tgz', sha256: digest,
          installer: { protocol: scenario === 'unsupported' ? 2 : 1, sha256: digest } });
      }
      expect(url).toMatch(/\/install-i247.sh$/);
      writeFileSync(args[args.indexOf('--output') + 1], scenario === 'tampered' ? '# altered' : installer);
      return '';
    });
    const invoke = () => updatePublishedPackage(root, config, scenario === 'version' ? version : sha, {}, vi.fn());
    if (scenario === 'version' || scenario === 'sha') expect(invoke()).toEqual({ sha, version, restartRequired: true });
    else expect(invoke).toThrow(/Unsupported i247 installer protocol|digest mismatch|preparation failed|inconsistent with the pinned target/);
    expect(transport.mock.calls.filter(([command]) => command === 'bash')).toHaveLength(
      ['unsupported', 'tampered'].includes(scenario) ? 0 : 1,
    );
  },
);

test('delegates a modern source checkout without using legacy npm pack', () => {
  const root = join(temp.path, 'runtime');
  const config = join(temp.path, 'i247.yaml');
  const run = vi.fn<typeof runtimeCommand>((command, args, cwd) => {
    if (args[0] === 'clone') {
      const entry = join(args.at(-1)!, 'tools/package');
      mkdirSync(entry, { recursive: true });
      writeFileSync(join(entry, 'install-from-ref.ts'), '');
    }
    if (args[0] === 'rev-parse') return sha;
    if (command === 'node') {
      expect(args).toEqual(['--experimental-strip-types', 'tools/package/install-from-ref.ts', '1', root, config, sha]);
      expect(cwd.endsWith('/source')).toBe(true);
      return JSON.stringify({ sha, version, restartRequired: false });
    }
    expect(command).toBe('git');
    return '';
  });
  expect(updatePackageFromSource(root, config, sha, undefined, vi.fn(), run)).toEqual({ sha, version, restartRequired: false });
  expect(run).toHaveBeenCalledTimes(4);
});

test.each(['manual', 'json', 'default-runtime'])('reports the package installer result using %s', async format => {
  vi.resetModules();
  const root = join(temp.path, 'runtime');
  vi.stubEnv('I247_RUNTIME', root);
  try {
    const packages = await import('../../src/runtime/package-runtime.js');
    vi.mocked(packages.updatePackage).mockReturnValueOnce({ sha, version, restartRequired: false });
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'installer', 'artifact', sha, digest, version,
      format === 'default-runtime' ? '' : root, format === 'manual' ? '' : 'config', format]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await import('../../src/runtime/package-install-main.js');
    expect(packages.updatePackage).toHaveBeenCalledWith(root, format === 'manual' ? undefined : 'config',
      { artifact: 'artifact', sha, digest, version }, console.error);
    expect(log).toHaveBeenCalledWith(format === 'manual' ? `Launcher: ${join(root, 'bin/i247')}` :
      JSON.stringify({ sha, version, restartRequired: false }));
  } finally { vi.unstubAllEnvs(); }
});

test.each(['offline', 'bundled', 'ready'])('prepares locked dependencies within the candidate: %s', scenario => {
  const root = join(temp.path, 'runtime');
  const config = join(temp.path, 'i247.yaml');
  const artifact = join(temp.path, 'archive');
  writeFileSync(artifact, installer);
  const phase = vi.mocked(runtimeCommand).mockImplementation((command, args, cwd) => {
    if (command === 'tar') {
      mkdirSync(join(cwd, 'bin'));
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'i247', version }));
      writeFileSync(join(cwd, 'package-lock.json'), '{}');
      if (scenario === 'bundled') mkdirSync(join(cwd, 'node_modules'));
    } else if (command === 'npm') {
      expect(args).toEqual(['ci', '--omit=dev', '--ignore-scripts']);
      if (scenario === 'offline') throw new Error('Offline cache miss');
    } else if (args[0] === 'version') {
      return JSON.stringify({ sha });
    }
    return '';
  });
  const install = () => updatePackage(root, config, { artifact, sha, digest, version }, vi.fn());
  if (scenario === 'ready') expect(install()).toEqual({ sha, version, restartRequired: false });
  else expect(install).toThrow(scenario === 'offline' ? 'Offline cache miss' : 'contains bundled dependencies');
  expect(phase.mock.calls.filter(([command]) => command === 'npm')).toHaveLength(scenario === 'bundled' ? 0 : 1);
});
