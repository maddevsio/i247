import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { stringify } from 'yaml';
import { readAdrCatalog, validateAdrCatalog } from './adr-catalog.js';
import { parseAdr } from './adr-document.js';
import type { Adr } from './adr-schema.js';

function replaceMetadata(source: string, record: Adr) {
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---/, () => `---\n${stringify(record).trimEnd()}\n---`);
}

export function newAdr(root: string, title: string, tags: string[]) {
  const records = readAdrCatalog(root);
  const id = String(Math.max(0, ...records.map(record => Number(record.id))) + 1).padStart(4, '0');
  const template = readFileSync(join(root, 'template.md'), 'utf8');
  const record = { ...parseAdr(template), id, title, tags, date: new Date().toISOString().slice(0, 10) };
  const source = replaceMetadata(template, record);
  parseAdr(source);
  const vocabulary: string[] = JSON.parse(readFileSync(join(root, 'tags.json'), 'utf8'));
  if (tags.some(tag => !vocabulary.includes(tag))) throw new Error('Unknown ADR tag');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) throw new Error('Title must contain an ASCII letter or digit for the filename');
  const file = join(root, 'active', `${id}-${slug}.md`);
  writeFileSync(file, source, { flag: 'wx' });
  validateAdrCatalog(root, true);
  return { id, title, file };
}

export function supersedeAdr(root: string, oldId: string, newId: string) {
  const records = readAdrCatalog(root);
  const old = records.find(record => record.id === oldId);
  const replacement = records.find(record => record.id === newId);
  if (!old || !replacement || oldId === newId || old.status !== 'accepted' || replacement.status !== 'accepted') throw new Error('Supersede requires two distinct active ADRs');
  const oldSource = readFileSync(old.file, 'utf8');
  const newSource = readFileSync(replacement.file, 'utf8');
  const { file: oldFile, ...oldRecord } = old;
  const { file: newFile, ...newRecord } = replacement;
  writeFileSync(newFile, replaceMetadata(newSource, { ...newRecord, supersedes: [...newRecord.supersedes, oldId] }));
  writeFileSync(oldFile, replaceMetadata(oldSource, { ...oldRecord, status: 'superseded', superseded_by: newId }));
  renameSync(oldFile, join(root, 'archived', basename(oldFile)));
  validateAdrCatalog(root, true);
  return { superseded: oldId, replacement: newId };
}
