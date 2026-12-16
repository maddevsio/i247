import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from './fixtures/temp-directory.js';

it('reads a clean checkout through prefix globals with writes and network disabled', () => {
  const checkout = temporaryDirectory('version-cold-');
  const sha = 'f'.repeat(40);
  try {
    for (const path of ['bin/i247.mjs', 'scripts/build', 'src/runtime/version-info.mjs', 'package.json']) {
      const target = join(checkout.path, path);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(path, target, { recursive: true });
    }
    writeFileSync(join(checkout.path, '.git'), 'gitdir: /controlled/git');
    const git = join(checkout.path, 'bin/git');
    writeFileSync(git, `#!/bin/sh
[ "$*" = "rev-parse HEAD" ] || exit 99
printf '%s\\n' '${sha}'
`, { mode: 0o755 });

    const denyNetwork = 'import net from "node:net"; import dgram from "node:dgram"; const deny = () => { throw Error("Network disabled"); }; net.Socket.prototype.connect = deny; dgram.createSocket = deny;';
    const args = ['--permission', '--allow-fs-read=*', '--allow-child-process',
      '--disable-warning=ExperimentalWarning', '--import', `data:text/javascript,${encodeURIComponent(denyNetwork)}`,
      'bin/i247.mjs', '--quiet', '--config', 'version', '--format=json', 'version'];
    const result = spawnSync(process.execPath, args, {
      cwd: checkout.path, env: { PATH: join(checkout.path, 'bin') }, encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    const { version } = JSON.parse(readFileSync(join(checkout.path, 'package.json'), 'utf8')) as { version: string };
    expect(JSON.parse(result.stdout)).toEqual({ origin: 'source', sha, version });
    for (const path of ['node_modules', 'dist', '.state']) expect(existsSync(join(checkout.path, path))).toBe(false);
  } finally { checkout.remove(); }
});
