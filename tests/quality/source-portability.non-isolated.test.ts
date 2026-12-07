import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { checkSourcePortability } from '../../src/quality/source-portability.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('reports tracked source paths with line numbers and permits portable code and local configuration', () => {
  const directory = temporaryDirectory('source-portability-');
  const root = directory.path;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
  const write = (path: string, contents: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  const linux = ['', 'home', 'casey_47', 'repo'].join('/');
  const mac = ['', 'Users', 'taylor.q', 'repo'].join('/');
  const windows = ['D:', 'Users', 'river-42', 'repo'].join(String.raw`\\`);
  const mount = ['', 'run', 'media', 'kit99', 'work-disk', 'repo'].join('/');
  try {
    git('init', '--quiet');
    write('src/domain/example.ts', [
      'const relative = "./home/example/repo";',
      'const home = join(homedir(), "repo");',
      'const system = "/usr/local/bin";',
      'const mount = "/mnt/shared";',
      'const data = process.env.XDG_CONFIG_HOME;',
      'const shell = "$HOME/work";',
    ].join('\n'));
    write('src/domain/config.json', JSON.stringify({ path: linux }));
    write('i247.yaml', `path: ${mac}\n`);
    write('.state/local.ts', `const path = '${linux}';`);
    write('scripts/deleted.sh', linux);

    git('add', '--', '.');
    rmSync(join(root, 'scripts/deleted.sh'));
    write('scripts/untracked.sh', `cd '${mac}'`);
    expect(() => checkSourcePortability(root)).not.toThrow();

    write('src/domain/example.ts', ['', linux, mac, windows].map(path => `'${path}'`).join('\r\n'));
    write('scripts/setup.sh', `cd '${mount}'\n`);
    git('add', '--', 'scripts/setup.sh');
    expect(() => checkSourcePortability(root)).toThrow([
      'scripts/setup.sh:1: Machine-specific absolute path',
      'src/domain/example.ts:2: Machine-specific absolute path',
      'src/domain/example.ts:3: Machine-specific absolute path',
      'src/domain/example.ts:4: Machine-specific absolute path',
    ].join('\n'));
  } finally {
    directory.remove();
  }
});
