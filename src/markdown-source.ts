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

/** Mask comments without changing offsets or interpreting comment markers in fenced code. */
export function maskComments(body: string): string {
  let comment = false;
  let fence: { character: string; width: number } | null = null;
  return body.split('\n').map(line => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence.character && delimiter[1].length >= fence.width && delimiter[2].trim() === '') fence = null;
      return line;
    }
    if (!comment && delimiter) {
      fence = { character: delimiter[1][0], width: delimiter[1].length };
      return line;
    }
    const result = maskCommentLine(line, comment);
    comment = result.comment;
    return result.masked;
  }).join('\n');
}

/** Use one real canonical heading when present, otherwise all unmanaged issue text. */
export function requirementsText(body: string): string {
  for (const [start, end] of [['<!-- project-24-7:metadata:start -->', '<!-- project-24-7:metadata:end -->'], ['<!-- project-24-7:execution:start -->', '<!-- project-24-7:execution:end -->']]) {
    const section = managedSection(body, start, end);
    if (section) body = body.slice(0, section.start) + body.slice(section.end);
  }
  const headings = markdownLines(maskComments(body)).filter(item => !item.code && /^## (?:Outcome(?: and problem)?|Problem and bounded result)[ \t]*\r?$/.test(item.line));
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

function maskCommentLine(line: string, comment: boolean) {
  let masked = '';
  for (let i = 0; i < line.length;) {
    if (!comment && line[i] === '\\' && i + 1 < line.length) { masked += line.slice(i, i + 2); i += 2; continue; }
    if (!comment && line[i] === '`') {
      const closing = inlineCodeEnd(line, i);
      if (closing !== null) { masked += line.slice(i, closing); i = closing; continue; }
    }
    if (!comment && line.startsWith('<!--', i)) comment = true;
    if (comment) {
      const end = line.indexOf('-->', i);
      const length = end < 0 ? line.length - i : end + 3 - i;
      masked += ' '.repeat(length); i += length;
      if (end >= 0) comment = false;
    } else masked += line[i++];
  }
  return { masked, comment };
}

function inlineCodeEnd(line: string, i: number) {
  const run = /^`+/.exec(line.slice(i))![0];
  const spans = /`+/g;  spans.lastIndex = i + run.length;
  let closing: RegExpExecArray | null;
  do { closing = spans.exec(line); } while (closing && closing[0].length !== run.length);
  return closing ? closing.index + run.length : null;
}
