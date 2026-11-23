import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export const testRoots = ['tests', 'lint-plugins'];

const conformanceFile = /^tests\/cli\/cli\.conformance(?:-.*)?\.test\.ts$/;
const isolationMarker = /\.(?:non-isolated|isolated)(?=\.)/g;
const isolationSuffix = /\.(?:non-isolated|isolated)\.test\.ts$/;

export function validateTestIsolation(root: string): void {
  const errors: string[] = [];
  for (const directory of testRoots) {
    const entries = readdirSync(join(root, directory), { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.test.ts')) continue;
      const path = relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/');
      const markers = [...entry.name.matchAll(isolationMarker)];
      if (conformanceFile.test(path) && markers.length === 0) continue;
      if (!conformanceFile.test(path) && markers.length === 1 && isolationSuffix.test(entry.name)) continue;
      errors.push(path);
    }
  }
  if (errors.length) {
    throw new Error(`Test isolation must be declared exactly once in the filename (*.isolated.test.ts or *.non-isolated.test.ts):\n${errors.sort().join('\n')}`);
  }
}
