import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { parseAdr } from './adr-document.ts';
import { validateAdrReferences, validateProjectAdrReferences } from './adr-references.ts';
import type { Adr } from './adr-schema.ts';

function readCatalog(root: string, catalog: string, tags: string[]) {
  return readdirSync(join(root, catalog)).filter(name => name !== '.gitkeep').map(name => {
    const file = join(root, catalog, name);
    try {
      const adr = parseAdr(readFileSync(file, 'utf8'));
      if (name !== `${adr.id}.md`) throw new Error('1: invalid decision filename');
      if ((adr.status === 'accepted') !== (catalog === 'active')) throw new Error('1: status/catalog mismatch');
      if (adr.tags.some(tag => !tags.includes(tag))) throw new Error('1: unknown tag');
      if ((adr.status === 'superseded') !== (adr.superseded_by !== null)) throw new Error('1: invalid superseded_by for status');
      return { ...adr, file };
    } catch (error) {
      throw new Error(`${file}:${(error as Error).message.replaceAll(/\s+/g, ' ')}`, { cause: error });
    }
  });
}

function validateLinks(records: (Adr & { file: string })[]) {
  const index = new Map<string, Adr>();
  for (const record of records) {
    if (index.has(record.id)) throw new Error(`${record.file}:2: duplicate decision id`);
    index.set(record.id, record);
  }
  for (const record of records) {
    for (const prior of record.supersedes) {
      if (prior === record.id || index.get(prior)?.superseded_by !== record.id) throw new Error(`${record.file}:1: ADR ${record.id}: broken supersedes link ${prior}`);
    }
    if (record.superseded_by !== null && !index.get(record.superseded_by)?.supersedes.includes(record.id)) {
      throw new Error(`${record.file}:1: ADR ${record.id}: broken superseded_by link`);
    }
  }
}

const adrTagsSchema = z.array(z.string().min(1)).min(1);

export function readAdrTags(root: string) {
  return adrTagsSchema.parse(JSON.parse(readFileSync(join(root, 'tags.json'), 'utf8')));
}

export function readAdrCatalog(root: string) {
  const tags = readAdrTags(root);
  const records = ['active', 'archived'].flatMap(catalog => readCatalog(root, catalog, tags));
  validateLinks(records);
  const targets = new Map(records.map(record => [record.id, resolve(record.file)]));
  for (const record of records) validateAdrReferences(record.file, targets, root);
  return records;
}

export function validateAdrCatalog(root: string, projectRoot?: string) {
  const records = readAdrCatalog(root);
  if (projectRoot) validateProjectAdrReferences(projectRoot, new Map(records.map(record => [record.id, resolve(record.file)])), root);
  return records.length;
}
