import { markdownLines } from './markdown-source.js';

const sections = ['Evidence', 'Impact', 'Immediate correction', 'Permanent fix'];

export function findingText(source: string): string {
  const text = source.replaceAll('\r\n', '\n').trim();
  const headings = markdownLines(text).filter(row => !row.code && /^## /.test(row.line));
  if (Buffer.byteLength(text) > 60000 || text.includes('<!--') || headings.length !== 4 || headings[0].offset !== 0 ||
      headings.some((row, index) => row.line !== `## ${sections[index]}` || !text.slice(row.offset + row.line.length, headings[index + 1]?.offset).trim())) throw new Error('Finding input requires four nonempty sections: Evidence, Impact, Immediate correction, Permanent fix (maximum 60000 bytes; no HTML comments)');
  return text;
}

export function findingHeader(body: string) {
  const match = /^\| Class \| First seen \| Occurrences \| Fixed by \|\n\| --- \| --- \| --- \| --- \|\n\| ([a-z-]+) \| (\d{4}-\d{2}-\d{2}) \| ([1-9]\d*)(\+?) \| ([^\n]+) \|\n/.exec(body);
  if (!match || !Number.isSafeInteger(Number(match[3])) || Number(match[3]) >= Number.MAX_SAFE_INTEGER) throw new Error('Malformed finding header');
  return { row: match[0], class: match[1], firstSeen: match[2], occurrences: Number(match[3]), lowerBound: match[4], fixedBy: match[5] };
}

export function renderFindingHeader(kind: string, firstSeen: string, count: number, lowerBound: string, fixes: string): string {
  return `| Class | First seen | Occurrences | Fixed by |\n| --- | --- | --- | --- |\n| ${kind} | ${firstSeen} | ${count}${lowerBound} | ${fixes} |\n`;
}
