import { markdownLines } from '../cli/markdown-source.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { readNativeIssue } from '../native/native-read.js';
import { references } from './task-template.js';

/** Keep generated provenance separate from authored requirements. */
export function taskProvenance(repository: string, input: string, value: string | undefined, previous = '') {
  const numbers = references(value, 'Found in');
  if (numbers.length > 1) throw new VerbRefusal('Found in requires one finding');
  const prior = provenanceLines(previous)[0]?.line.trim();
  const header = numbers.length ? `Found in: #${numbers[0]}` : prior;
  const authored = provenanceLines(input);
  if (header && authored.length) throw new VerbRefusal(`Input line "${authored[0].line.trim()}": the tool writes Found in:; remove this line from input`);
  for (const number of numbers) readNativeIssue(repository, number);
  return header ? input.replace(/(## [^\n]+\n)/, `$1\n${header}\n`) : input;
}

function provenanceLines(text: string) {
  return markdownLines(text).filter(item => !item.code && /^\s*Found in:/.test(item.line));
}
