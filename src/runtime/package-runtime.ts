import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commandPhase } from '../platform/command-progress.js';
import { activateRuntime, prepareSourceRelease, runtimeCommand } from './harness-runtime.js';
import { prepareRuntimeState } from './prepare-runtime-state.js';

type PackagePin = { artifact: string; sha: string; digest: string; version?: string };
const packageDigest = '.package-digest';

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

function verifyLauncher(launcher: string, cwd: string, sha: string, config: string): void {
  let version: string;
  try { version = runtimeCommand(launcher, ['--version'], cwd, process.env).trim(); }
  catch (error) { throw new Error(`Package launcher could not execute at ${resolve(cwd, launcher)}`, { cause: error }); }
  if (version !== sha) throw new Error('Installed package source SHA does not match the pinned revision');
  try { runtimeCommand(launcher, ['--quiet', '--config', config, 'config', 'check'], cwd, process.env); }
  catch (error) { throw new Error(`Package could not validate configuration at ${config}`, { cause: error }); }
}

/** The caller obtains the artifact and its pins from a trusted source. */
export function updatePackage(root: string, config: string, pin: PackagePin, log: (line: string) => void): boolean {
  if (!/^[a-f0-9]{40}$/.test(pin.sha) || !/^[a-f0-9]{64}$/.test(pin.digest)) {
    throw new Error('Package update requires a full source SHA and SHA-256 digest in lowercase hex');
  }
  commandPhase('verify artifact');
  const bytes = readArtifact(pin.artifact);
  if (createHash('sha256').update(bytes).digest('hex') !== pin.digest) throw new Error('Package SHA-256 digest mismatch');
  const configPath = resolve(config);
  return activateRuntime(root, (release, current) => {
    commandPhase('unpack verified artifact');
    const archive = join(release, '.artifact.tgz');
    writeFileSync(archive, bytes);
    runtimeCommand('tar', ['-xzf', archive, '--strip-components', '1'], release, process.env);
    rmSync(archive);
    const manifest = JSON.parse(readFileSync(join(release, 'package.json'), 'utf8')) as { name: string; version: string };
    if (manifest.name !== 'i247' || typeof manifest.version !== 'string' || (pin.version !== undefined && pin.version !== manifest.version)) {
      throw new Error('Package name or version does not match the selected i247 release');
    }
    commandPhase('verify installed package and configuration');
    symlinkSync('i247.mjs', join(release, 'bin/i247'));
    verifyLauncher('./bin/i247', release, pin.sha, configPath);
    if (current && alreadyActive(current, release, pin.digest)) {
      verifyLauncher(resolve(root, 'bin/i247'), current, pin.sha, configPath);
      prepareRuntimeState(current, configPath, runtimeCommand);
      log(`Package already active: i247 ${manifest.version} (${pin.sha}) at ${current}`);
      return null;
    }
    prepareRuntimeState(release, configPath, runtimeCommand);
    writeFileSync(join(release, packageDigest), pin.digest);
    return `Package activated: i247 ${manifest.version} (${pin.sha}) at ${release}`;
  }, log);
}

/** Build an explicitly selected Git revision through the ordinary package path. */
export function updatePackageFromSource(root: string, config: string, ref: string, log: (line: string) => void, repository?: string): boolean {
  const staging = mkdtempSync(join(tmpdir(), 'i247-source-package-'));
  try {
    const checkout = join(staging, 'source');
    const env = { ...process.env, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '' };
    const sha = prepareSourceRelease(checkout, ref, env, runtimeCommand, repository);
    commandPhase('build package');
    runtimeCommand('npm', ['pack', '--pack-destination', staging], checkout, env);
    const archives = readdirSync(staging).filter(entry => entry.endsWith('.tgz'));
    if (archives.length !== 1) throw new Error('Source build did not produce one i247 package');
    const artifact = join(staging, archives[0]);
    const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
    return updatePackage(root, config, { artifact, sha, digest }, log);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
