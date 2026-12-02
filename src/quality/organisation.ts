import { roleLiteralErrors } from './role-literal-policy.js';
import { migrationPlacementErrors } from './migration-placement.js';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

type Rules = {
  maxFilesPerDirectory: number;
  retainedSourcePaths: string[];
  directories: Record<string, { allowedRootFiles: string[]; pathPattern: string; example: string }>;
};
const readRules = (root: string) => JSON.parse(readFileSync(join(root, '.organisation.json'), 'utf8')) as Rules;

function files(root: string, directory: string) {
  const base = join(root, directory);
  if (!existsSync(base)) return [];
  return readdirSync(base, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory()).map(entry => join(entry.parentPath, entry.name).slice(base.length + 1));
}

export function runOrganisationCheck(root = process.cwd(), placementOnly = false): void {
  const { directories, maxFilesPerDirectory, retainedSourcePaths } = readRules(root);
  const source = files(root, 'src');
  const tests = files(root, 'tests');
  const errors: string[] = [];
  errors.push(...placementErrors(root, directories, source), ...redundantPrefixes(source, retainedSourcePaths));
  if (!placementOnly) errors.push(...roleLiteralErrors(root, source), ...migrationPlacementErrors(root, source));
  const sourcePaths = new Set(source);
  const counts = new Map<string, number>();
  for (const path of tests.filter(path => path.endsWith('.test.ts'))) {
    const owner = path.slice(0, -'.test.ts'.length).split('.')[0] + '.ts';
    if (!sourcePaths.has(owner)) errors.push(`Orphan test: tests/${path} (expected src/${owner})`);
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

function redundantPrefixes(source: string[], retained: string[]) {
  return source.flatMap(path => {
    const directory = dirname(path);
    const prefix = basename(directory) + '-';
    const file = basename(path);
    if (!file.startsWith(prefix) || retained.includes(path)) return [];
    return [`Invalid placement: src/${path} repeats its directory name. Use src/${directory}/${file.slice(prefix.length)}.`];
  });
}

function placementErrors(root: string, directories: Rules['directories'], source: string[]) {
  const errors: string[] = [];
  for (const [directory, rule] of Object.entries(directories)) {
    const pattern = new RegExp(rule.pathPattern);
    for (const path of directory === 'src' ? source : files(root, directory)) {
      if (!rule.allowedRootFiles.includes(path) && !pattern.test(path)) {
        const version = path.match(/(?:^v|-v)([1-9][0-9]*)(?:[/.]|$)/)?.[1];
        const example = version ? rule.example.replace(/v[1-9][0-9]*/, `v${version}`) : rule.example;
        errors.push(`Invalid placement: ${directory}/${path} (allowed: ${rule.allowedRootFiles.join(', ')} or ${rule.pathPattern}; e.g. ${example})`);
      }
    }
  }
  return errors;
}
