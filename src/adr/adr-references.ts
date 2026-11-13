import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

/** Explicit `ADR` mentions and links are identities, not title searches. */
export function validateAdrReferences(file: string, records: Map<string, string>, root: string) {
  const source = readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const mentions = /(?<![/\w])ADR (?:`([a-z0-9]+(?:-[a-z0-9]+)*)`|([a-z0-9]+(?:-[a-z0-9]+)*))/g;
  for (const match of source.matchAll(mentions)) {
    const id = match[1] ?? match[2];
    if (!records.has(id)) throw new Error(`${file}:1: unknown ADR: ${id}`);
  }
  const catalogs = ['active', 'archived'].map(name => resolve(root, name));
  for (const match of source.matchAll(/\]\(<?([^\s)#>]+\.md)(?:#[^\s)>]*)?>?(?:\s+"[^"]*")?\)/g)) {
    const target = resolve(dirname(file), decodeURIComponent(match[1]));
    if (catalogs.some(catalog => target.startsWith(catalog + sep))) requireTarget(file, records, target);
  }
  for (const match of source.matchAll(/\b(active|archived)\/([a-z0-9./%-]+)\.md\b/g)) {
    requireTarget(file, records, resolve(root, match[1], `${decodeURIComponent(match[2])}.md`));
  }
}

function requireTarget(file: string, records: Map<string, string>, target: string) {
  const id = basename(target, '.md');
  if (records.get(id) !== target) throw new Error(`${file}:1: unknown ADR: ${id} (${target})`);
}

export function validateProjectAdrReferences(root: string, records: Map<string, string>, catalogRoot: string) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !['node_modules', 'dist', 'tests'].includes(entry.name)) validateProjectAdrReferences(file, records, catalogRoot);
    } else if (/\.(?:md|ts|yaml|json)$/.test(entry.name)) validateAdrReferences(file, records, catalogRoot);
  }
}
