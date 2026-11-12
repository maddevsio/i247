import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

it('runs Make directly from source without dist or compiler calls and preserves output and failure behavior', () => {

  const temp = temporaryDirectory('runtime-make-');

  const root = temp.path;

  const make = sourceMake(root);
try {
  prepareSourceCheckout(root);

    const args = ['briefing', 'FORMAT=json', 'ROLE=implementer', 'PROJECT=example'];
  checkRuntimeSelectors(root, make);

    const started = performance.now();

    const cold = make(args);

    const coldMs = performance.now() - started;

    expect(cold.status, cold.stderr).toBe(0);

    expect(JSON.parse(cold.stdout)).toMatchObject({ kind: 'startup-context', role: 'implementer' });

    expect(existsSync(join(root, 'dist'))).toBe(false);

    // A stale generated entry cannot influence the source command.
    mkdirSync(join(root, 'dist'));

    writeFileSync(join(root, 'dist/main.js'), "throw new Error('stale generated entry');");

    const warmed = performance.now();

    const warm = make(['capacity', 'FORMAT=json']);

    expect(warm.status, warm.stderr).toBe(0);

    expect(JSON.parse(warm.stdout)).toMatchObject({ source: 'command', status: 'unknown', reason: 'malformed' });

    console.info(`runtime smoke: cold=${Math.round(coldMs)}ms warm=${Math.round(performance.now() - warmed)}ms; compiler calls=0`);

    rmSync(join(root, 'dist'), { recursive: true });

    // Fresh source edits, including imports, are observed without a build step.
    writeFileSync(join(root, 'src/main.ts'), "import { value } from './smoke-value.js';\nprocess.stdout.write(JSON.stringify({ value }));\n");

    writeFileSync(join(root, 'src/smoke-value.ts'), 'export const value = 42;\n');

    expect(JSON.parse(make(['capacity', 'FORMAT=json']).stdout)).toEqual({ value: 42 });

    // CLI scenarios own behavior; this wrapper smoke verifies selector forwarding.
    const wiring = make(['--just-print', 'pr-status', 'pr-status-update', 'pr-check', 'task-deliver', 'PR=29', 'ISSUE=25']).stdout;

    expect(wiring.match(/--issue "\$ISSUE"/g)).toHaveLength(4);

    const cleanup = make(['--just-print', 'task-cleanup', 'ROLE=reviewer', 'SESSION=bound-thread', 'PROJECT=example', 'ISSUE=25']).stdout;

    expect(cleanup).toContain('--role "$ROLE" --session "$SESSION"');

    expect(cleanup).toContain('--issue "$ISSUE"');

    expect(cleanup).toContain('task-cleanup');

    expect(cleanup).not.toMatch(/--pr\s/);

    writeFileSync(join(root, 'src/smoke-value.ts'), "throw new Error('source-failed'); export const value = 43;\n");

    const failed = make(['capacity', 'FORMAT=json']);

    expect(failed.status).not.toBe(0);

    expect(failed.stdout).toBe('');

    expect(failed.stderr).toContain('source-failed');

    expect(existsSync(join(root, 'dist'))).toBe(false);
} finally { temp.remove(); }
}, 60000);

function sourceMake(root: string) {
  return (args: string[]) => spawnSync('make', ['--no-print-directory', ...args], {
    cwd: root, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, ROLE: undefined, SESSION: undefined, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '' },
  });
}

function prepareSourceCheckout(root: string) {

  mkdirSync(join(root, 'bin'));

  writeFileSync(join(root, 'bin/gh'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(join(root, 'github-access'))}, 'called');
process.stderr.write('Unexpected GitHub access in runtime smoke');
process.exitCode = 97;
`, { mode: 0o755 });

  for (const file of ['src', 'scripts', 'examples', 'Makefile', 'package.json', 'package-lock.json', 'tsconfig.json']) cpSync(file, join(root, file), { recursive: true, preserveTimestamps: true });

  const config = configuration();

  config.capacitySource = { command: [process.execPath, '-e', "process.stdout.write('{}')"], cwd: root, cacheFile: join(root, 'capacity-cache') };

  writeFileSync(join(root, 'examples/factory.yaml'), JSON.stringify(config));

  symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'));
}

function checkRuntimeSelectors(root: string, make: ReturnType<typeof sourceMake>) {

  for (const selectors of [[], ['ROLE=', 'PROJECT=example'], ['ROLE=reviewer', 'PROJECT=']]) {
    const rejected = make(['briefing', 'FORMAT=json', ...selectors]);
    expect(rejected.status).not.toBe(0);
    expect(rejected.stdout).toBe('');
  }

  const editRefusal = make(['task-edit', 'ROLE=coordinator', 'SESSION=actual-thread', 'PROJECT=example', 'ISSUE=8', 'STATE=invalid']);

  expect(editRefusal.status).toBe(2);

  expect(editRefusal.stdout).toBe('');

  expect(editRefusal.stderr.match(/^refused: .*$/gm)).toHaveLength(1);

  expect(editRefusal.stderr).not.toContain('at runTaskEdit');

  expect(existsSync(join(root, 'github-access'))).toBe(false);

  for (const command of ['pr-status-update', 'pr-check', 'task-deliver']) {
    const refused = make([command, 'PROJECT=example', 'PR=17', 'ISSUE=8']);
    expect(refused.status, refused.stderr).toBe(2);
    expect(refused.stdout).toBe('');
    expect(refused.stderr.match(/^refused: .*$/gm)).toEqual([
      expect.stringContaining(`make ${command} PROJECT=example ROLE=<role> SESSION=<thread> PR=17 ISSUE=8`),
    ]);
    expect(refused.stderr).not.toContain('at runGithubCommand');
  }

  const forwarded = make(['--just-print', 'task-edit', 'ROLE=coordinator', 'SESSION=actual-thread', 'PROJECT=example', 'ISSUE=8', 'INPUT=updated.md', 'DRY_RUN=1']).stdout;

  expect(forwarded).toContain('task-edit --state "$STATE" --format "$FORMAT" --issue "$ISSUE" --input-file "$INPUT" --dry-run');
}
