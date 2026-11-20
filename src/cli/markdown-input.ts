import { isMap, isScalar, parseDocument } from 'yaml';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Encoding metadata only; request validation belongs to commandSchema. */
export function markdownEncoding(command: string) {
  let field: 'summary' | 'text';
  if (command === 'task-impl') field = 'summary';
  else if (['review', 'decide', 'task-new', 'task-edit', 'finding'].includes(command)) field = 'text';
  else return undefined;
  const selectors = markdownSelectors(command);
  const verdict = markdownVerdict(command);
  const body = command === 'task-impl' ? 'Implemented the assigned criteria with linked AC evidence.\n' : '## Evidence\nMarkdown with "quotes" and `code`.\n';
  return { bodyField: field, example: `---\n${selectors}${verdict}---\n${body}` };
}

function markdownSelectors(command: string): string {
  if (command === 'task-new') return 'title: Example task\nstate: auto\n';
  if (command === 'finding') return 'title: Example finding\nclass: defect\n';
  return `issue: "289"\n${['review', 'decide', 'task-impl'].includes(command) ? 'pr: "123"\n' : ''}`;
}

function markdownVerdict(command: string): string {
  switch (command) {
    case 'review': return 'verdict: approve\n';
    case 'decide': return 'verdict: accept\n';
    case 'task-edit': return 'state: auto\n';
    default: return '';
  }
}

export function markdownRequest(command: string, source: string): Record<string, unknown> {
  const encoding = markdownEncoding(command);
  if (!encoding) throw new VerbRefusal('Markdown input is not supported for this verb');
  const match = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(source);
  if (!match || match.index !== 0) throw new VerbRefusal('Markdown input requires opening and closing --- front matter delimiters');
  const document = parseDocument(match[1], { schema: 'core', version: '1.2', prettyErrors: false, logLevel: 'silent' });
  if (document.errors.length || document.warnings.length || !isMap(document.contents)) throw new VerbRefusal('Invalid YAML front matter; supply a scalar mapping');
  if (document.contents.tag) throw new VerbRefusal('Explicit YAML tags are not allowed in front matter');
  const result = Object.create(null) as Record<string, unknown>;
  for (const { key, value } of document.contents.items) {
    if (!isScalar(key) || typeof key.value !== 'string' || !isScalar(value)) throw new VerbRefusal('Front matter keys must be strings and values must be scalars');
    if (key.tag || value.tag) throw new VerbRefusal('Explicit YAML tags are not allowed in front matter');
    result[key.value] = value.value;
  }
  if (Object.hasOwn(result, encoding.bodyField)) throw new VerbRefusal('Body field must appear only in the Markdown body');
  result[encoding.bodyField] = source.slice(match[0].length);
  return result;
}
