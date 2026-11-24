import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { FactoryConfig } from '../config/config.js';
import { authorize, type Actor } from '../config/authorization.js';

const errorTextLimit = 1_024;
const outputTextLimit = 8_192;
const privateFileMode = 0o600;

interface VerificationResult {
  passed: boolean;
  command: string[];
  checkout: string;
  before: string | null;
  after: string | null;
  exitCode: number | null;
  signal: string | null;
  error: string | null;
  stdout: string;
  stderr: string;
}

function git(root: string, args: string[]): string {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 65536 });
  if (result.error || result.status !== 0) throw new Error('Unable to inspect verification checkout');
  return result.stdout.trim();
}

/** Only a trusted project's named Make target runs; caller arguments never become shell code. */
export function runVerification(config: FactoryConfig, actor: Actor,
  input: { projectId: string; revision: string; check: string; checkout: string }): VerificationResult {
  authorize(config, actor, 'verification.run');
  const project = (config.id === input.projectId) ? config : undefined;
  const check = project?.verification?.[input.check];
  if (!check || !/^[a-f0-9]{40}$/.test(input.revision)) throw new Error('Verification requires configured project/check and exact full revision');
  const root = project!.root;
  const result: VerificationResult = { passed: false, command: ['make', '--no-print-directory', check.target],
    checkout: root, before: null, after: null, exitCode: null, signal: null, error: null, stdout: '', stderr: '' };
  try {
    const actual = realpathSync(root);
    if (realpathSync(input.checkout) !== actual || realpathSync(git(actual, ['rev-parse', '--show-toplevel'])) !== actual) {
      throw new Error('Expected checkout does not match configured project root');
    }
    result.before = git(actual, ['rev-parse', 'HEAD']);
    if (result.before !== input.revision || git(actual, ['status', '--porcelain']) !== '') {
      throw new Error('Verification requires the exact revision and a clean checkout before execution');
    }
    const execution = executeVerification(result, actual, check.timeoutMs);
    result.after = git(actual, ['rev-parse', 'HEAD']);
    if (result.after !== input.revision || git(actual, ['status', '--porcelain']) !== '') {
      throw new Error('Revision or checkout changed during verification');
    }
    result.passed = !execution.error && execution.status === 0;
  } catch (error) {
    result.error = String(error).slice(0, errorTextLimit);
  }
  return result;
}

function executeVerification(result: VerificationResult, actual: string, timeoutMs: number) {
  const environment = { ...process.env };
  for (const key of ['MAKEFILES', 'MAKE', 'MAKE_COMMAND', 'MAKEFLAGS', 'MFLAGS', 'MAKEOVERRIDES', 'GNUMAKEFLAGS', 'MAKELEVEL',
    'CONFIG', 'DB', 'ROLE', 'SESSION', 'TASK', 'REVISION', 'CHECK', 'CHECKOUT', 'PROJECT']) delete environment[key];
  const directory = mkdtempSync(join(tmpdir(), 'i247-verify-'));
  const streams: number[] = [];
  try {
    for (const name of ['stdout', 'stderr']) streams.push(openSync(join(directory, name), 'wx+', privateFileMode));
    const execution = spawnSync(result.command[0], result.command.slice(1), { cwd: actual,
      env: environment, timeout: timeoutMs, killSignal: 'SIGKILL', stdio: ['ignore', ...streams] });
    result.exitCode = execution.status;
    result.signal = execution.signal;
    [result.stdout, result.stderr] = streams.map(readOutputPrefix);
    result.error = execution.error ? execution.error.message.slice(0, errorTextLimit) : null;
    return execution;
  } finally {
    streams.forEach(closeSync);
    rmSync(directory, { recursive: true, force: true });
  }
}

function readOutputPrefix(fd: number) {
  const buffer = Buffer.alloc(outputTextLimit);
  const size = readSync(fd, buffer, 0, buffer.length, 0);
  return new StringDecoder('utf8').write(buffer.subarray(0, size));
}
