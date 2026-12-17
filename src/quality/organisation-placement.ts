import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

type Rules = {
  maxFilesPerDirectory: number;
  sourceEntryPoints: string[];
  binaryEntryPoints: string[];
  retainedSourcePaths: string[];
  relocatedSourcePaths: Record<string, string>;
  migrations: Record<string, { pattern: string; example: string }>;
};

export function checkPlacement(root: string) {
  const rules = JSON.parse(readFileSync(join(root, '.organisation.json'), 'utf8')) as Rules;
  const files = (directory: string) => readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(join(root, directory).length + 1));
  const source = files('src');
  const tools = existsSync(join(root, 'tools')) ? files('tools') : [];
  const tests = files('tests');
  const errors: string[] = [];
  if (existsSync(join(root, 'bin'))) {
    for (const path of readdirSync(join(root, 'bin'))) {
      if (!rules.binaryEntryPoints.includes(path)) errors.push(`Invalid placement: bin/${path}; put build helpers in scripts/build/.`);
    }
  }
  const counts = new Map<string, number>();
  errors.push(...migrationPlacementErrors(source, rules.migrations));
  for (const path of source) errors.push(...sourcePlacementErrors(path, rules));
  for (const path of tests.filter(path => path.endsWith('.test.ts'))) {
    const owner = path.slice(0, -'.test.ts'.length).split('.')[0] + '.ts';
    if (!source.includes(owner) && !tools.includes(owner)) errors.push(`Orphan test: tests/${path} (expected src/${owner} or tools/${owner})`);
  }
  for (const path of [...source.map(path => `src/${path}`), ...tools.map(path => `tools/${path}`), ...tests.map(path => `tests/${path}`)]) {
    const directory = dirname(path);
    counts.set(directory, (counts.get(directory) ?? 0) + 1);
  }
  for (const [directory, count] of counts) {
    if (count > rules.maxFilesPerDirectory) errors.push(`Directory file limit: ${directory} (${count} > ${rules.maxFilesPerDirectory})`);
  }
  return { source, errors };
}

function migrationPlacementErrors(source: string[], rules: Rules['migrations']) {
  const errors: string[] = [];
  for (const [directory, rule] of Object.entries(rules)) {
    const pattern = new RegExp(rule.pattern);
    for (const path of source.filter(file => file.startsWith(directory + '/'))) {
      if (!pattern.test(path.slice(directory.length + 1))) errors.push(`Invalid migration placement: src/${path}; use src/${directory}/${rule.example}.`);
    }
  }
  return errors;
}

function sourcePlacementErrors(path: string, rules: Rules) {
  const directory = dirname(path);
  const file = basename(path);
  const prefix = basename(directory) + '-';
  const errors: string[] = [];
  if (directory === '.' && !rules.sourceEntryPoints.includes(file)) {
    errors.push(`Top-level domain file: src/${path}; use src/<domain>/<file>`);
  }
  if (file.startsWith(prefix) && !rules.retainedSourcePaths.includes(path)) {
    errors.push(`Invalid placement: src/${path} repeats its directory name; use src/${directory}/${file.slice(prefix.length)}.`);
  }
  const destination = relocatedSourcePath(path, rules);
  if (destination) errors.push(`Invalid placement: src/${path}; use src/${destination}.`);
  return errors;
}

function relocatedSourcePath(path: string, rules: Rules) {
  if (Object.hasOwn(rules.relocatedSourcePaths, path)) return rules.relocatedSourcePaths[path];
  if (path.startsWith('t3/')) return `ade/${path}`;
  const file = basename(path);
  if (/^t3-(?:.+-)?(?:rpc|transport|projection|read-session)\.ts$/.test(file)) {
    return `ade/t3/${file.slice('t3-'.length)}`;
  }
}
