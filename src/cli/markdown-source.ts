import { templateRequirements } from '../task/template-requirements.ts';
import { maskComments } from './markdown-comments.ts';
export { maskComments } from './markdown-comments.ts';

/** Locate structural lines while keeping original byte-for-byte text and offsets. */
export function markdownLines(body: string) {
  let fence: { character: string; width: number } | null = null;
  let offset = 0;
  return body.split('\n').map(line => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const code = fence !== null || delimiter !== null;
    if (fence) {
      if (delimiter && delimiter[1][0] === fence.character && delimiter[1].length >= fence.width && delimiter[2].trim() === '') fence = null;
    } else if (delimiter) fence = { character: delimiter[1][0], width: delimiter[1].length };
    const result = { line, offset, code };
    offset += line.length + 1;
    return result;
  });
}

export function managedSection(body: string, start: string, end: string) {
  const markers = markdownLines(body).filter(item => !item.code && [start, end].includes(item.line.trim()));
  if (markers.length === 0) return null;
  if (markers.length !== 2 || markers[0].line.trim() !== start || markers[1].line.trim() !== end) throw new Error('Malformed or duplicate managed metadata markers');
  return { start: markers[0].offset, end: markers[1].offset + markers[1].line.length,
    content: body.slice(markers[0].offset + markers[0].line.length, markers[1].offset) };
}

/** Remove only factory projections, leaving human text for admission validation. */
export function unmanagedIssueText(body: string): string {
  for (const [start, end] of [['<!-- project-24-7:metadata:start -->', '<!-- project-24-7:metadata:end -->'], ['<!-- project-24-7:execution:start -->', '<!-- project-24-7:execution:end -->']]) {
    const section = managedSection(body, start, end);
    if (section) body = body.slice(0, section.start) + body.slice(section.end);
  }
  return restoreCriteria(body);
}

/** Restore requirement bullets before hashing the published table. */
export function restoreCriteria(body: string): string {
  return body.replace(/^\| Criterion \| Status \| Evidence \| Remaining work \/ owner \|\n\| --- \| --- \| --- \| --- \|\n((?:\| \*\*AC-\d+\*\*[^\n]*\n)+)/gm,
    (_table, rows: string) => rows.trimEnd().split('\n').map(row => '- [ ] ' + row.split(' | ')[0].slice(2).replaceAll('&#124;', '|')).join('\n') + '\n');
}

/** Prefer template requirement sections; retain legacy extraction for older issue formats. */
export function requirementsText(body: string): string {
  body = unmanagedIssueText(body);
  const lines = markdownLines(maskComments(body));
  const template = templateRequirements(body, lines);
  if (template !== null) return template;
  const headings = lines.filter(item => !item.code && /^## (?:Outcome(?: and problem)?|Problem and bounded result)[ \t]*\r?$/.test(item.line));
  if (headings.length === 0) {
    // Managed views add surrounding separators; they must not change the snapshot.
    body = body.trim();
    if (!body) throw new Error('Issue lacks canonical requirements or non-empty body; unknown');
    return body;
  }
  if (headings.length !== 1) throw new Error('Ambiguous canonical requirements heading');
  if (/^## (?:Outcome|Problem and bounded result)[ \t]*\r?$/.test(headings[0].line)) {
    const content = maskComments(body.slice(headings[0].offset + headings[0].line.length));
    const next = markdownLines(content).find(item => !item.code && /^ {0,3}#{1,6}(?:[ \t]+|\r?$)/.test(item.line));
    if (!content.slice(0, next?.offset).trim()) throw new Error('Issue lacks outcome requirements; unknown');
  }
  return body.slice(headings[0].offset);
}
