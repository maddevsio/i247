const escapedCharacterLength = 2;
const commentEnd = '-->';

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

function maskCommentLine(line: string, comment: boolean) {
  let masked = '';
  for (let i = 0; i < line.length;) {
    if (!comment && line[i] === '\\' && i + 1 < line.length) { masked += line.slice(i, i + escapedCharacterLength); i += escapedCharacterLength; continue; }
    if (!comment && line[i] === '`') {
      const closing = inlineCodeEnd(line, i);
      if (closing !== null) { masked += line.slice(i, closing); i = closing; continue; }
    }
    if (!comment && line.startsWith('<!--', i)) comment = true;
    if (comment) {
      const end = line.indexOf(commentEnd, i);
      const length = end < 0 ? line.length - i : end + commentEnd.length - i;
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
