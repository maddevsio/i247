import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from './fixtures/temp-directory.js';

it('maps an error thrown by a compiled module back to its source line through the launcher', () => {
  const temp = temporaryDirectory('launcher-source-map-');
  try {
    cpSync(resolve('bin'), join(temp.path, 'bin'), { recursive: true, verbatimSymlinks: true });
    cpSync(resolve('scripts/build'), join(temp.path, 'scripts/build'), { recursive: true, verbatimSymlinks: true });
    mkdirSync(join(temp.path, 'dist'));
    writeFileSync(join(temp.path, 'package.json'), '{"type":"module"}');
    writeFileSync(join(temp.path, 'dist/main.js'), 'import "./error.js";');
    const map = { version: 3, file: 'error.js', sources: ['../src/error.ts'], names: [], mappings: 'AAAA', sourcesContent: ['throw new Error("mapped error");'] };
    writeFileSync(join(temp.path, 'dist/error.js'), 'throw new Error("mapped error");\n//# sourceMappingURL=error.js.map');
    writeFileSync(join(temp.path, 'dist/error.js.map'), JSON.stringify(map));
    const result = spawnSync(process.execPath, [join(temp.path, 'bin/i247.mjs')], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('src/error.ts:1');
    expect(result.stdout).toBe('');
  } finally { temp.remove(); }
});
