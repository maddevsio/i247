import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { organisationErrors } from '../../src/quality/organisation.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'import-direction-'));
  roots.push(root);
  mkdirSync(join(root, 'tests'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, 'src', path)), { recursive: true });
    writeFileSync(join(root, 'src', path), content);
  }
  return root;
}
const policy = { entryPoints: ['main.ts'], maxFilesPerDirectory: 64 };
it('enforces completed layer cuts through the organisation gate for every import form', () => {
  const root = fixture({
    'config/settings.ts': "import type { Task } from '../task/task.js'; export { board } from '../board/board.js';",
    'output/render.ts': "const load = import('../ci/ci.js'); type Task = import('../task/task.js').Task; import(`../task/fetch.js`);",
    'github/read.ts': "import '../bootstrap/bootstrap.js'; const delivery = require('../delivery/delivery.js');",
  });
  expect(organisationErrors(root, policy)).toEqual([
    'Import direction: src/config/settings.ts -> ../task/task.js',
    'Import direction: src/config/settings.ts -> ../board/board.js',
    'Import direction: src/github/read.ts -> ../bootstrap/bootstrap.js',
    'Import direction: src/github/read.ts -> ../delivery/delivery.js',
    'Import direction: src/output/render.ts -> ../ci/ci.js',
    'Import direction: src/output/render.ts -> ../task/task.js',
    'Import direction: src/output/render.ts -> ../task/fetch.js',
  ]);
});
it('permits downward dependencies and leaves uncut domains unchanged', () => {
  const root = fixture({
    'config/settings.ts': "import './local.js'; import { github } from '../github/read.js'; import type { Data } from '../model/data.js';",
    'output/render.ts': "export * from '../config/settings.js'; export const path = '../task/task.js'; export const value = 1; type Label = '../task/task.js'; import(`../task/${value}.js`);",
    'github/read.ts': "import { wait } from '../platform/wait.js'; import fs from 'node:fs'; const data = read('../task/task.js'); call('ignored', '../task/task.js'); obj.require('../task/task.js');",
    'task/task.ts': "import '../output/render.js';",
    'github/data.json': '{}',
  });
  expect(organisationErrors(root, policy)).toEqual([]);
});
it('normalizes parent paths and rejects upward dependencies between the cut layers', () => {
  const root = fixture({
    'github/nested/read.ts': "export * from '../../output/render.js';",
    'config/settings.ts': "import '../output/render.js';",
  });
  expect(organisationErrors(root, policy)).toEqual([
    'Import direction: src/config/settings.ts -> ../output/render.js',
    'Import direction: src/github/nested/read.ts -> ../../output/render.js',
  ]);
});
