import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTION, CATALOG_SCORE, VERSION } from './profile.ts';
import { execute, successful } from './process.ts';
import { readReport, requireHol } from './verdict.ts';

const metadataTimeoutMs = 30000;
const setupTimeoutMs = 60000;
const scanTimeoutMs = 180000;
const LOCK = '8624edaefb1d9d6f4c8b19cc8fd35ed641df836375320bb379ffc240555d6b15';
const WHEELS = {
  plugin_scanner: '3175249e7820532c65f002374e67a7f709810672824ec64e5b63e754f41009a4',
  hol_guard: 'aedee82a75d284ab35cda147b20217750470faebdc38ef26fa1ef2768d4ea5ed',
};

function verifyDigest(path: string, expected: string) {
  const actual = createHash('sha256').update(readFileSync(path)).digest('hex');
  requireHol(actual === expected, 'pinned scanner dependency digest mismatch');
}

function scannerRuntime(cwd: string, env: NodeJS.ProcessEnv) {
  const runtime = join(cwd, 'runtime.txt');
  const url = `https://raw.githubusercontent.com/hashgraph-online/ai-plugin-scanner-action/${ACTION}/scanner-runtime-requirements.txt`;
  const run = (command: string, args: string[], timeout: number, reason: string) =>
    successful(command, args, { cwd, env, timeout, reason });
  run('curl', ['-fsSL', '-o', runtime, url], metadataTimeoutMs, 'scanner runtime lock download');
  verifyDigest(runtime, LOCK);
  run('python3.12', ['-I', '-m', 'venv', 'venv'], setupTimeoutMs, 'scanner environment setup');
  const python = join(cwd, 'venv/bin/python');
  const pip = ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check'];
  const index = ['--index-url', 'https://pypi.org/simple', '--only-binary=:all:', '--no-deps'];
  const wheels = Object.entries(WHEELS).map(([name, digest]) => {
    run(python, [...pip, 'download', ...index, '--platform', 'any', `${name}==${VERSION}`], setupTimeoutMs, 'scanner wheel download');
    const wheel = join(cwd, `${name}-${VERSION}-py3-none-any.whl`);
    verifyDigest(wheel, digest);
    return wheel;
  });
  run(python, [...pip, 'install', ...index, '--require-hashes', '-r', runtime], scanTimeoutMs, 'scanner runtime installation');
  run(python, [...pip, 'install', '--no-index', '--no-deps', ...wheels], setupTimeoutMs, 'scanner wheel installation');
  return python;
}

export function scan(cwd: string, source: string, tracked: ReadonlySet<string>, path: string) {
  const env = { PATH: path, HOME: cwd };
  const python = scannerRuntime(cwd, env);
  const report = join(cwd, 'report.json');
  const inputs = {
    MODE: 'scan', PLUGIN_DIR: source, FORMAT: 'json', OUTPUT: report, PROFILE: 'default',
    TRUST_REPOSITORY_POLICY: 'false', ONLINE: 'false', REPORT_TO_HOL: 'false', PR_COMMENT: 'off',
    PUBLISH_HINT: 'false', UPLOAD_SARIF: 'false', WRITE_STEP_SUMMARY: 'false', SUBMISSION_ENABLED: 'false',
    MIN_SCORE: String(CATALOG_SCORE), FAIL_ON: 'none',
  };
  const { status } = execute(python, ['-I', '-m', 'codex_plugin_scanner.action_runner'],
    { cwd, env: { ...env, ...inputs }, timeout: scanTimeoutMs, reason: 'scanner' });
  requireHol(status === 0 || status === 1, 'scanner failed');
  const result = readReport(report, source, tracked);
  requireHol(status === 0 || result.score < CATALOG_SCORE, 'scanner failed');
  return result;
}
