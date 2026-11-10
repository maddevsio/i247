import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('rejects dead-code findings and empty scans with the exact configured gate flags', () => {
  const directory = mkdtempSync(join(tmpdir(), 'deadcode-gate-'));
  const binary = resolve('node_modules/.bin/jscpd');
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const [, ...args] = scripts.deadcode.split(' ');
  copyFileSync('.jscpd-deadcode.json', join(directory, '.jscpd-deadcode.json'));
  const scan = () => spawnSync(binary, args, { cwd: directory, encoding: 'utf8' });
  try {
    expect(scan().status).toBe(1);
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'main.ts' }));
    writeFileSync(join(directory, 'main.ts'), 'export function startup() { return 1; }\nconsole.log(startup());\n');
    expect(scan().status).toBe(0);
    writeFileSync(join(directory, 'orphan.ts'), 'export const unusedValue = 42;\n');
    const failure = scan();
    expect(failure.status).toBe(1);
    expect(failure.stdout).toContain('orphan.ts');
    expect(failure.stdout).toContain('dead code findings');
  } finally {
    rmSync(directory, { recursive: true });
  }
});
