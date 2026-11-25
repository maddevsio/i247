import { roleLiteralErrors } from './role-literal-policy.js';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const entryPoint = 'main.ts';
const maxFilesPerDirectory = 64;

export function runOrganisationCheck(root = process.cwd()): void {
  const files = (directory: string) => readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(join(root, directory).length + 1));
  const source = files('src');
  const tests = files('tests');
  const errors = roleLiteralErrors(root, source);
  const counts = new Map<string, number>();
  for (const path of source) {
    if (dirname(path) === '.' && path !== entryPoint) errors.push(`Top-level domain file: src/${path}`);
  }
  for (const path of tests.filter(path => path.endsWith('.test.ts'))) {
    const owner = path.slice(0, -'.test.ts'.length).split('.')[0] + '.ts';
    if (!source.includes(owner)) errors.push(`Orphan test: tests/${path} (expected src/${owner})`);
  }
  for (const path of [...source.map(path => `src/${path}`), ...tests.map(path => `tests/${path}`)]) {
    const directory = dirname(path);
    counts.set(directory, (counts.get(directory) ?? 0) + 1);
  }
  for (const [directory, count] of counts) {
    if (count > maxFilesPerDirectory) errors.push(`Directory file limit: ${directory} (${count} > ${maxFilesPerDirectory})`);
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
