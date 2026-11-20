const lineLengthLimit = 160;
const checklistHeadings = new Set(['Decision', 'Consequences']);
const headings = ['Context', 'Decision', 'Why', 'Consequences'];

export function validateAdrBody(body: string, offset: number) {
  let section = -1;
  let populated = false;
  for (const [index, line] of body.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const location = offset + index;
    if (line.startsWith('## ')) {
      if (section >= 0 && !populated) throw new Error(`${location}: empty section`);
      section++;
      if (line !== `## ${headings[section]}`) throw new Error(`${location}: required sections in order`);
      populated = false;
      continue;
    }
    if (section < 0) throw new Error(`${location}: expected Context heading`);
    if (line.length > lineLengthLimit) throw new Error(`${location}: line exceeds ${lineLengthLimit} characters`);
    const checklist = checklistHeadings.has(headings[section]);
    const pattern = checklist ? /^- [^—\r\n]*[^\s—][^—\r\n]* — \S.*$/ : /^- \S.*$/;
    if (!pattern.test(line)) throw new Error(`${location}: ${checklist ? 'expected Item — state checklist' : 'expected bullet line'}`);
    populated = true;
  }
  if (section !== headings.length - 1 || !populated) throw new Error(`${offset}: missing or empty required section`);
}
