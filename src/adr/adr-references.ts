import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Explicit ADR mentions and links are identities, not title searches. */
export function validateAdrReferences(file: string, ids: Set<string>, local = false) {
  const source = readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const mentions = local ? /(?<![/\w])ADR (?:`([a-z0-9]+(?:-[a-z0-9]+)*)`|([a-z0-9]+(?:-[a-z0-9]+)*))/g : /\bADR (?:`([a-z0-9]+(?:-[a-z0-9]+)*)`|([a-z0-9]+(?:-[a-z0-9]+)+|[0-9]+))/g;
  const links = local ? /\]\((?:(?:\.\.\/)?(?:active|archived)\/)?([^/) ]+)\.md\)/g : /\badr\/(?:active|archived)\/([^/) ]+)\.md/g;
  for (const match of source.matchAll(mentions)) requireId(file, ids, match[1] ?? match[2]);
  for (const match of source.matchAll(links)) requireId(file, ids, match[1]);
}

function requireId(file: string, ids: Set<string>, id: string) {
  if (!ids.has(id)) throw new Error(`${file}:1: unknown ADR reference ${id}`);
}

export function validateProjectAdrReferences(root: string, ids: Set<string>) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !['node_modules', 'dist', 'tests'].includes(entry.name)) validateProjectAdrReferences(file, ids);
    } else if (/\.(?:md|ts|yaml|json)$/.test(entry.name)) validateAdrReferences(file, ids);
  }
}
