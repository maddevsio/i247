import { managedSection, markdownLines, maskComments } from './markdown-source.js';
import { VerbRefusal } from './verb-refusal.js';

/** One-time import only. Ordinary task readers never consult legacy body or label metadata. */
export function legacyMetadata(body: string, labels: string[]) {
  const { body: cleaned, links } = legacyHeader(body);
  const priorities = labels.filter(label => /^priority:/i.test(label));
  if (priorities.length > 1) throw new VerbRefusal('Migration: conflicting priority labels');
  const kinds = legacyKinds(labels);
  const types = [...new Set(kinds.map(label => label.split(':').at(-1)!.toLowerCase()))];
  if (types.length > 1) throw new VerbRefusal('Migration: conflicting issue kind labels');
  const type = types[0] ? types[0][0].toUpperCase() + types[0].slice(1) : links ? 'Task' : undefined;
  return { body: cleaned, links, priority: priorities[0]?.slice(9).toLowerCase(), type, removeLabels: [...priorities, ...kinds] };
}

function legacyReferences(value: string) {
  if (value === '—') return [];
  if (!/^#[1-9][0-9]*(?:[\s,]+#[1-9][0-9]*)*$/.test(value)) throw new VerbRefusal('Migration: invalid legacy issue reference');
  const numbers = value.match(/\d+/g)!.map(Number);
  if (numbers.some(number => !Number.isSafeInteger(number)) || new Set(numbers).size !== numbers.length) throw new VerbRefusal('Migration: unsafe or duplicate legacy reference');
  return numbers;
}

function unmanaged(body: string) {
  for (const name of ['metadata', 'execution']) {
    const section = managedSection(body, `<!-- project-24-7:${name}:start -->`, `<!-- project-24-7:${name}:end -->`);
    if (section) body = body.slice(0, section.start) + body.slice(section.start, section.end).replace(/[^\n]/g, ' ') + body.slice(section.end);
  }
  return body;
}

function provenanceBody(body: string, reference: string) {
  const heading = markdownLines(maskComments(unmanaged(body))).find(row => !row.code && /^## /.test(row.line));
  if (!heading) throw new VerbRefusal('Migration: Found in provenance requires a task section');
  const offset = heading.offset + heading.line.length;
  return body.slice(0, offset) + `\n\nFound in: ${reference}` + body.slice(offset);
}

function legacyKinds(labels: string[]) {
  const kinds = labels.filter(label => /^(?:type|kind):/i.test(label) || /^(?:task|bug|feature)$/i.test(label));
  if (kinds.some(label => !/^(?:(?:type|kind):)?(?:task|bug|feature)$/i.test(label))) throw new VerbRefusal('Migration: unknown legacy issue kind');
  return kinds;
}

function legacyHeader(body: string) {
  const visible = unmanaged(body);
  const rows = markdownLines(maskComments(visible)).filter(row => !row.code && row.line.trim());
  const first = rows[0];
  const header = first && /^\s*\|\s*(?:Field|Поле)\s*\|/.test(first.line);
  if (!header) return { body, links: null };
  const names = legacyRows(first.line);
  if (!/^\s*\|\s*---\s*\|\s*---\s*\|\s*$/.test(rows[1]?.line ?? '')) throw new VerbRefusal('Migration: malformed legacy header separator');
  const links = names.map((name, index) => {
    const row = rows[index + 2];
    const match = row && new RegExp(`^\\s*\\|\\s*${name}\\s*\\|\\s*([^|]*)\\|\\s*$`).exec(row.line);
    if (!match) throw new VerbRefusal('Migration: incomplete legacy task header');
    return legacyReferences(match[1].trim());
  });
  if (links[0].length > 1) throw new VerbRefusal('Migration: multiple parents');
  const provenance = legacyProvenance(rows[5]?.line);
  const last = provenance ? rows[5] : rows[4];
  const end = last.offset + last.line.length;
  let cleaned = body.slice(0, first.offset) + body.slice(end);
  if (provenance) cleaned = provenanceBody(cleaned, provenance[1]);
  return { body: cleaned, links };
}

function legacyRows(header: string) {
  const russian = header.includes('Поле');
  const expected = russian ? /^\s*\|\s*Поле\s*\|\s*Значение\s*\|\s*$/ : /^\s*\|\s*Field\s*\|\s*Value\s*\|\s*$/;
  if (!expected.test(header)) throw new VerbRefusal('Migration: malformed legacy task header columns');
  return russian ? ['Родитель', 'Зависит от', 'Блокирует'] : ['Parent', 'Depends on', 'Blocks'];
}

function legacyProvenance(row: string | undefined) {
  if (row === undefined) return null;
  const found = /^\s*\| Found in \| (#[1-9][0-9]*) \|\s*$/.exec(row);
  if (/^\s*\|\s*Found in\s*\|/.test(row) && !found) throw new VerbRefusal('Migration: invalid Found in provenance');
  return found;
}
