import { parse } from 'yaml';
import { adrSchema } from './adr-schema.ts';
import { validateAdrBody } from './adr-body.ts';

export function parseAdr(source: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  if (!match) throw new Error('1: missing YAML front matter');
  let record;
  try { record = adrSchema.parse(parse(match[1])); }
  catch (cause) { throw new Error('2: invalid front matter schema or YAML', { cause }); }
  const frontmatterOverheadLines = 3;
  validateAdrBody(match[2], match[1].split(/\r?\n/).length + frontmatterOverheadLines);
  return record;
}
