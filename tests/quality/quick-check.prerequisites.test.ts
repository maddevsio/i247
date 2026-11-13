import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('checks declared tool minima and authentication through controlled shell processes without network', () => {
  const { temp, declarations, fake, run, passes, refuses } = prerequisiteScenario();

  try {
    for (const [tool, , minimum] of declarations) fake(tool, minimum);
    passes();
    expect(readFileSync(join(temp.path, 'calls'), 'utf8')).toBe('auth\n');
    const readme = readFileSync('README.md', 'utf8');
    for (const [tool, label, minimum] of declarations) {
      expect(readme).toContain(`${tool === 'gh' ? 'GitHub CLI (`gh`)' : label} ${minimum} or newer`);
      rmSync(join(temp.path, tool));
      refuses(label, 'missing', minimum);
      fake(tool, minimum, 1);
      refuses(label, 'unavailable', minimum);
      fake(tool, '0.0.0');
      refuses(label, '0.0.0', minimum);
      for (const invalid of ['garbage', '2.x.0', '', '22.13.0-rc.1']) {
        fake(tool, invalid);
        expect(run().status).toBe(2);
      }
      const [major, minor, patch = 0] = minimum.split('.').map(Number);
      fake(tool, `${major! - 1}.99.99`);
      expect(run().status).toBe(2);
      if (minor! > 0) {
        fake(tool, `${major}.${minor! - 1}.99`);
        expect(run().status).toBe(2);
      }
      for (const version of [`${major! + 1}.0.0`, `${major}.${minor! + 1}.0`, `${major}.${minor}.${patch! + 1}`]) {
        fake(tool, version);
        passes();
      }
      fake(tool, minimum);
    }
    writeFileSync(join(temp.path, 'make'), '#!/bin/sh\necho BSD Make 99.0\n', { mode: 0o755 });
    refuses('GNU Make', 'unknown', '3.81');
    fake('make', '4.0');
    const unauthenticated = run('1');
    expect(unauthenticated.status).toBe(2);
    expect(unauthenticated.stderr).toBe('gh: found 2.45.0; required >= 2.45.0 and authenticated access; run gh auth login or set GH_TOKEN, then retry make setup.\n');
    expect(unauthenticated.stdout).toBe('');
    passes();
    const workflow = readFileSync('.github/workflows/check.yml', 'utf8');
    expect(workflow).toContain('GH_TOKEN: ${{ github.token }}');
    expect(workflow.indexOf('sh scripts/check-prerequisites.sh')).toBeLessThan(workflow.indexOf('make ci-check PHASE=install'));
  } finally { temp.remove(); }
}, 30000);

function prerequisiteScenario() {

  const temp = temporaryDirectory('prerequisites-');

  const checker = join(process.cwd(), 'scripts/check-prerequisites.sh');

  const declarations = readFileSync(checker, 'utf8').split("done <<'TOOLS'\n")[1]!.split('\nTOOLS')[0]!
    .split('\n').map(line => line.split('|') as [string, string, string]);

  const banners: Record<string, string> = { node: 'v', git: 'git version ', make: 'GNU Make ', gh: 'gh version ' };

  // The Node auth wrapper has its own boundary test in github-auth.test.ts.
  // Keep this shell checker matrix cheap by routing its controlled auth call directly.
  const fake = (tool: string, version: string, exit = 0) => writeFileSync(join(temp.path, tool),
    `#!/bin/sh\n${tool === 'node' ? `if [ "$1" != --version ]; then [ "$1" = --experimental-strip-types ] && [ "$2" = '${process.cwd()}/scripts/../src/github/github-auth-main.ts' ] || exit 99; exec '${temp.path}/gh' auth status; fi\n` : ''}if [ "$1" = auth ]; then echo auth >> '${temp.path}/calls'; echo secret-diagnostic >&2; exit "\${AUTH_EXIT:-0}"; fi\nprintf '%s\\n' '${banners[tool]}${version}'\nexit ${exit}\n`, { mode: 0o755 });

  const run = (auth = '0') => spawnSync('/bin/sh', [checker], {
    cwd: temp.path, encoding: 'utf8', env: { PATH: temp.path, AUTH_EXIT: auth },
  });

  const passes = () => {
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe('');
  };

  const refuses = (label: string, found: string, minimum: string) => {
    const result = run();
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr.split('\n')).toHaveLength(2);
    expect(result.stderr).toContain(`${label}: found ${found}; required >= ${minimum}`);
  };
  return { temp, declarations, fake, run, passes, refuses };
}
