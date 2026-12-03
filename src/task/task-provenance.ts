import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { markdownLines } from '../cli/markdown-source.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { references } from './task-template.js';

/** Keep generated provenance separate from authored requirements. */
export function taskProvenance(repository: string, input: string | undefined, value: string | undefined, previous = '', fields = taskFieldsDriver()) {
  const numbers = references(value, 'Found in');
  if (numbers.length > 1) throw new VerbRefusal('Found in requires one finding');
  const prior = provenanceLine(previous)?.line;
  const header = numbers.length ? `Found in: #${numbers[0]}` : prior;
  let source = input ?? previous;
  const authored = provenanceLine(source);
  if (header && authored && input !== undefined) throw new VerbRefusal(`Input line "${authored.line}": the tool writes Found in:; remove this line from input`);
  if (authored && input === undefined) source = source.slice(0, source.indexOf('\n') + 1) + source.slice(authored.offset + authored.line.length).replace(/^\n+/, '\n');
  for (const number of numbers) fields.readIssue(repository, number);
  return header ? source.replace(/(## [^\n]+\n)/, `$1\n${header}\n`) : source;
}

function provenanceLine(text: string) {
  const first = markdownLines(text).slice(1).find(item => item.line.trim());
  return first && !first.code && /^Found in:/.test(first.line) ? first : undefined;
}
