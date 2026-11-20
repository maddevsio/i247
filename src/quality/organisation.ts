import { importDirectionErrors } from './import-direction-policy.js';
import { roleLiteralErrors } from './role-literal-policy.js';
import { commandEntryErrors } from './command-entry-policy.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface OrganisationPolicy { entryPoints: string[]; maxFilesPerDirectory: number }

export function organisationErrors(root: string, policy: OrganisationPolicy): string[] {
  if (!Number.isInteger(policy.maxFilesPerDirectory) || policy.maxFilesPerDirectory < 1) {
    throw new Error('maxFilesPerDirectory must be a positive integer');
  }
  const files = (directory: string) => readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(join(root, directory).length + 1));
  const source = files('src');
  const tests = files('tests');
  const errors: string[] = [...importDirectionErrors(root, source), ...commandEntryErrors(root, source), ...roleLiteralErrors(root, source)];
  const counts = new Map<string, number>();
  for (const path of source) {
    if (dirname(path) === '.' && !policy.entryPoints.includes(path)) errors.push(`Top-level domain file: src/${path}`);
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
    if (count > policy.maxFilesPerDirectory) errors.push(`Directory file limit: ${directory} (${count} > ${policy.maxFilesPerDirectory})`);
  }
  return errors;
}

export function runOrganisationCheck(root = process.cwd()): void {
  const policy = JSON.parse(readFileSync(join(root, '.organisation.json'), 'utf8')) as OrganisationPolicy;
  const errors = organisationErrors(root, policy);
  if (errors.length) throw new Error(errors.join('\n'));
}
