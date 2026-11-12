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
    if (line.length > 160) throw new Error(`${location}: line exceeds 160 characters`);
    const checklist = section === 1 || section === 3;
    const pattern = checklist ? /^- [^—\r\n]*[^\s—][^—\r\n]* — \S.*$/ : /^- \S.*$/;
    if (!pattern.test(line)) throw new Error(`${location}: ${checklist ? 'expected Item — state checklist' : 'expected bullet line'}`);
    populated = true;
  }
  if (section !== 3 || !populated) throw new Error(`${offset}: missing or empty required section`);
}
