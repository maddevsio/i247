import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { prepareRuntimeState } from '../../src/runtime/prepare-runtime-state.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('reports an unavailable migration subprocess without activating the prepared release', () => {
  const temp = temporaryDirectory('prepared-runtime-');
  try {
    const release = join(temp.path, 'dist', 'runtime');
    mkdirSync(release, { recursive: true });
    writeFileSync(join(release, 'prepare-runtime-state-main.js'), '');
    const run = () => { throw new Error('subprocess did not start'); };
    expect(() => prepareRuntimeState(temp.path, 'selected.yaml', run)).toThrow('Workflow SQLite migration failed');
  } finally { temp.remove(); }
});
