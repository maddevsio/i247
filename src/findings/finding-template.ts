import { findingRows } from './finding-rows.js';
import { markdownLines } from '../cli/markdown-source.js';

const sections = ['Evidence', 'Impact', 'Immediate correction', 'Permanent fix'];

export function findingText(source: string): string {
  const text = source.replaceAll('\r\n', '\n').trim();
  const headings = markdownLines(text).filter(row => !row.code && /^## /.test(row.line));
  if (Buffer.byteLength(text) > 60000 || text.includes('<!--') || headings.length !== 4 || headings[0].offset !== 0 ||
      headings.some((row, index) => row.line !== `## ${sections[index]}` || !text.slice(row.offset + row.line.length, headings[index + 1]?.offset).trim())) throw new Error('Finding input requires four nonempty sections: Evidence, Impact, Immediate correction, Permanent fix (maximum 60000 bytes; no HTML comments)');
  return text;
}

export function findingHeader(body: string, title = '') {
  if (body.includes('| # | Problem | Seen | Fix | Status |')) {
    const rows = findingRows(body);
    const kind = /Finding \[([a-z-]+)\]/i.exec(title);
    if (!kind) throw new Error('Finding title requires class in brackets');
    const fixes = [...new Set(rows.flatMap(row => row.fix.match(/(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#[1-9]\d*/g) ?? []))];
    return { row: '', class: kind[1], firstSeen: rows[0].seen, occurrences: rows.reduce((count, row) => count + row.occurrences, 0), lowerBound: '', fixedBy: fixes.join(', ') || '—' };
  }
  const match = /^\| Class \| First seen \| Occurrences \| Fixed by \|\n\| --- \| --- \| --- \| --- \|\n\| ([a-z-]+) \| (\d{4}-\d{2}-\d{2}) \| ([1-9]\d*)(\+?) \| ([^\n]+) \|\n/.exec(body);
  if (!match || !Number.isSafeInteger(Number(match[3])) || Number(match[3]) >= Number.MAX_SAFE_INTEGER) throw new Error('Malformed finding header');
  return { row: match[0], class: match[1], firstSeen: match[2], occurrences: Number(match[3]), lowerBound: match[4], fixedBy: match[5] };
}
