import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, ftruncateSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, sourceStamp, currentBuild, requireCleanPrimary } from './launcher-state.mjs';

function openBuildLock(lock) {
  try {
    return openSync(lock, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if (error.code !== 'EISDIR') throw error;
    throw new Error(`Build lock ${lock} is a directory with ambiguous ownership. Inspect it and verify that no build is using the checkout before removing an abandoned lock and retrying.`, { cause: error });
  }
}

function tryBuildLock(lock, fd) {
  const [command, args] = platform() === 'darwin'
    ? ['/usr/bin/perl', ['-MFcntl=:flock', '-e', 'flock(STDIN, LOCK_EX | LOCK_NB) or exit(($!{EAGAIN} || $!{EWOULDBLOCK}) ? 75 : 74);']]
    : ['flock', ['-n', '-E', '75', '0']];
  const result = spawnSync(command, args, { stdio: [fd, 'ignore', 'ignore'] });
  if (result.status === 0) return true;
  if (result.status === 75) return false;
  throw new Error(`Cannot acquire build lock ${lock} using ${command}: ${result.error?.message ?? `exit ${result.status}`}`);
}

function ownerEvidence(fd) {
  const buffer = Buffer.alloc(32);
  const size = readSync(fd, buffer, 0, buffer.length, 0);
  const pid = buffer.toString('utf8', 0, size);
  return /^[1-9]\d*\n$/.test(pid) ? `last recorded builder PID ${pid.trim()}` : 'owner PID unavailable';
}

function acquireBuildLock(lock, fd) {
  if (!fstatSync(fd).isFile()) throw new Error(`Build lock ${lock} is not a regular file; inspect its ownership before retrying`);
  const deadline = Date.now() + 180000;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  let waited = false;
  while (!tryBuildLock(lock, fd)) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for build lock ${lock} (${ownerEvidence(fd)}); inspect the holder and retry`);
    if (!waited && process.env.I247_QUIET_PROGRESS !== '1') process.stderr.write(`build: waiting on ${lock} (${ownerEvidence(fd)}; up to 3 minutes)\n`);
    waited = true;
    Atomics.wait(sleeper, 0, 0, 100);
  }
  ftruncateSync(fd, 0);
  writeSync(fd, `${process.pid}\n`, 0, 'utf8');
}

export function build(root) {
  const lock = join(root, '.state/build.lock');
  mkdirSync(join(root, '.state'), { recursive: true });
  // Keep the inode in place so every retry locks the same file.
  const fd = openBuildLock(lock);
  try {
    acquireBuildLock(lock, fd);
    buildLocked(root, fd);
  } finally {
    closeSync(fd);
  }
}

function buildLocked(root, fd) {
  const stage = join(root, '.i247-build-output');
  try {
    const before = sourceStamp(root);
    if (currentBuild(root, before)) return;
    requireCleanPrimary(root);
    rmSync(stage, { recursive: true, force: true });
    // The compiler can outlive an interrupted launcher and still writes to stage.
    run(root, process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', stage], { stdio: ['ignore', 2, 2, fd] });
    const after = sourceStamp(root);
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Sources changed during build; retry');
    const dist = join(root, 'dist');
    mkdirSync(dist, { recursive: true });
    rmSync(join(dist, '.build-stamp.json'), { force: true });
    for (const file of readdirSync(dist).filter(file => !['code-quality', 'npm-cache-scenarios.json'].includes(file))) rmSync(join(dist, file), { recursive: true, force: true });
    for (const file of readdirSync(stage)) renameSync(join(stage, file), join(dist, file));
    writeFileSync(join(dist, '.build-stamp.json'), JSON.stringify(after));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  if (process.argv[2] === '--package') {
    const stamp = sourceStamp(root);
    if (run(root, 'git', ['status', '--porcelain']).trim()) throw new Error('Package requires a clean source checkout');
    build(root);
    if (!currentBuild(root, stamp) || JSON.stringify(sourceStamp(root)) !== JSON.stringify(stamp)) throw new Error('Source revision changed during packaging');
    writeFileSync(join(root, 'dist/release.json'), JSON.stringify({ sha: stamp.sha, origin: 'source' }));
  } else build(root);
}
