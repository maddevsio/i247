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
  const [opening, closing, ...extra] = markers;
  if (extra.length || opening?.line.trim() !== start || closing?.line.trim() !== end) throw new Error('Malformed or duplicate managed metadata markers');
  return { start: markers[0].offset, end: markers[1].offset + markers[1].line.length,
    content: body.slice(markers[0].offset + markers[0].line.length, markers[1].offset) };
}

