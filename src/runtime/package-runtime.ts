import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commandPhase } from '../platform/command-progress.js';
import { launcherSha } from './launcher-version.js';
import { activateRuntime, runtimeCommand } from './activation.js';

import { archiveDigest, fullSourceSha, packageDigest, packageIdentityReceipt } from './package-pins.js';

type PackagePin = { artifact: string; sha: string; digest: string; version?: string };

function packageContents(root: string) {
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).map(entry => {
    const path = join(entry.parentPath, entry.name);
    let contents: Buffer | string | null = null;
    if (entry.isFile()) contents = readFileSync(path);
    else if (entry.isSymbolicLink()) contents = readlinkSync(path);
    return [relative(root, path), contents];
  }));
}

function alreadyActive(current: string, release: string, digest: string): boolean {
  const receipt = join(current, packageDigest);
  if (existsSync(receipt)) return readFileSync(receipt, 'utf8') === digest;
  // Older package updaters wrote only the unpacked files and launcher link.
  return existsSync(join(current, 'dist/release.json')) && isDeepStrictEqual(packageContents(current), packageContents(release));
}

function readArtifact(path: string): Buffer {
  try { return readFileSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new Error(`Local release package unavailable: ${path}; supply a retained artifact and its trusted pins`, { cause: error });
  }
}

function verifyLauncher(launcher: string, cwd: string, sha: string): void {
  let version: string | undefined;
  try { version = launcherSha(args => runtimeCommand(launcher, args, cwd, process.env)); }
  catch (error) { throw new Error(`Package launcher could not execute at ${resolve(cwd, launcher)}`, { cause: error }); }
  if (version !== sha) throw new Error('Installed package source SHA does not match the pinned revision');
}

function verifyConfig(launcher: string, cwd: string, config: string): void {
  try { runtimeCommand(launcher, ['--quiet', '--config', config, 'config', 'check'], cwd, process.env); }
  catch (error) {
    const diagnostics = String((error as Error).cause ?? '').trim();
    throw new Error(`Package could not validate configuration at ${config}${diagnostics ? `: ${diagnostics}` : ''}`, { cause: error });
  }
}

/** The caller obtains the artifact and its pins from a trusted source. */
export function updatePackage(root: string, config: string | undefined, pin: PackagePin, log: (line: string) => void) {
  if (!fullSourceSha.test(pin.sha) || !archiveDigest.test(pin.digest)) {
    throw new Error('Package update requires a full source SHA and SHA-256 digest in lowercase hex');
  }
  commandPhase('verify artifact');
  const bytes = readArtifact(pin.artifact);
  if (createHash('sha256').update(bytes).digest('hex') !== pin.digest) throw new Error('Package SHA-256 digest mismatch');
  const configPath = config === undefined ? undefined : resolve(config);
  let version = pin.version;
  const restartRequired = activateRuntime(root, (release, current) => {
    if (!configPath && current) throw new Error('An existing runtime requires --config for compatibility validation');
    commandPhase('unpack verified artifact');
    const archive = join(release, '.artifact.tgz');
    writeFileSync(archive, bytes);
    runtimeCommand('tar', ['-xzf', archive, '--strip-components', '1'], release, process.env);
    rmSync(archive);
    const manifest = JSON.parse(readFileSync(join(release, 'package.json'), 'utf8')) as { name: string; version: string };
    if (manifest.name !== 'i247' || typeof manifest.version !== 'string' || (pin.version !== undefined && pin.version !== manifest.version)) {
      throw new Error('Package name or version does not match the selected i247 release');
    }
    version = manifest.version;
    if (existsSync(join(release, 'package-lock.json'))) {
      if (existsSync(join(release, 'node_modules'))) throw new Error('Locked release contains bundled dependencies');
      commandPhase('install locked production dependencies');
      runtimeCommand('npm', ['ci', '--omit=dev', '--ignore-scripts'], release, process.env);
    }
    commandPhase('verify installed package and configuration');
    symlinkSync('i247.mjs', join(release, 'bin/i247'));
    verifyLauncher('./bin/i247', release, pin.sha);
    if (configPath && current && alreadyActive(current, release, pin.digest)) {
      const launcher = resolve(root, 'bin/i247');
      verifyLauncher(launcher, current, pin.sha);
      verifyConfig(launcher, current, configPath);
      log(`Package already active: i247 ${manifest.version} (${pin.sha}) at ${current}`);
      return null;
    }
    if (configPath) verifyConfig('./bin/i247', release, configPath);
    writeFileSync(join(release, packageDigest), pin.digest);
    writeFileSync(join(release, packageIdentityReceipt), JSON.stringify({ sha: pin.sha, version, digest: pin.digest }));
    return `Package activated: i247 ${manifest.version} (${pin.sha}) at ${release}`;
  }, log);
  return { restartRequired, sha: pin.sha, version };
}

export function invokeInstaller(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv,
  pin: { sha: string; version?: string }, run = runtimeCommand) {
  let output: string;
  try { output = run(command, args, cwd, env); }
  catch (error) {
    const diagnostic = (error as Error).cause;
    if (typeof diagnostic !== 'string' || !diagnostic.trim()) throw error;
    throw new Error(`${(error as Error).message}: ${diagnostic.trim()}`, { cause: error });
  }
  const result = JSON.parse(output) as { sha?: unknown; version?: unknown; restartRequired?: unknown } | null;
  if (result?.sha !== pin.sha || typeof result.version !== 'string' || typeof result.restartRequired !== 'boolean'
    || (pin.version !== undefined && result.version !== pin.version)) {
    throw new Error('i247 installer returned a result inconsistent with the pinned target');
  }
  return { sha: pin.sha, version: result.version, restartRequired: result.restartRequired };
}

/** Build a client artifact from a trusted, pinned commit and use normal package activation. */
export function updatePackageFromSource(root: string, config: string, sha: string, repo: string | undefined, log: (line: string) => void, run = runtimeCommand) {
  if (!fullSourceSha.test(sha)) throw new Error('Source update requires a full commit SHA for --ref');
  const scratch = mkdtempSync(join(tmpdir(), 'i247-source-'));
  const checkout = join(scratch, 'source');
  const env = { ...process.env, npm_config_cache: join(scratch, 'cache') };
  try {
    commandPhase('build pinned client artifact');
    run('git', ['clone', '--no-hardlinks', '--no-checkout', '--', repo ?? process.cwd(), checkout], process.cwd(), env);
    run('git', ['checkout', '--detach', sha], checkout, env);
    if (run('git', ['rev-parse', 'HEAD'], checkout, env).trim() !== sha) throw new Error('Source checkout differs from the pinned revision');
    const installer = 'tools/package/install-from-ref.ts';
    if (existsSync(join(checkout, installer))) {
      return invokeInstaller('node', ['--experimental-strip-types', installer, '1', resolve(root), resolve(config), sha], checkout, env, { sha }, run);
    }
    run('npm', ['ci'], checkout, env);
    run('npm', ['pack', '--pack-destination', scratch], checkout, env);
    const archives = readdirSync(scratch).filter(name => name.endsWith('.tgz'));
    if (archives.length !== 1) throw new Error('Expected one npm archive from the pinned source');
    const artifact = join(scratch, archives[0]);
    const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
    return updatePackage(root, config, { artifact, sha, digest }, log);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
