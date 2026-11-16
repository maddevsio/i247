import { isMap, isScalar, parseDocument } from 'yaml';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Encoding metadata only; request validation belongs to commandSchema. */
export function markdownEncoding(command: string) {
  const field = command === 'task-impl' ? 'summary'
    : ['review', 'decide', 'task-new', 'task-edit', 'finding'].includes(command) ? 'text' : undefined;
  if (!field) return undefined;
  const selectors = command === 'task-new' ? 'title: Example task\nstate: auto\n'
    : command === 'finding' ? 'title: Example finding\nclass: defect\n'
      : `issue: "289"\n${['review', 'decide', 'task-impl'].includes(command) ? 'pr: "123"\n' : ''}`;
  const verdict = command === 'review' ? 'verdict: approve\n' : command === 'decide' ? 'verdict: accept\n' : command === 'task-edit' ? 'state: auto\n' : '';
  const body = command === 'task-impl' ? 'Implemented the assigned criteria with linked AC evidence.\n' : '## Evidence\nMarkdown with "quotes" and `code`.\n';
  return { bodyField: field, example: `---\nproject: i247\n${selectors}${verdict}---\n${body}` };
}

export function markdownRequest(command: string, source: string): Record<string, unknown> {
  const encoding = markdownEncoding(command);
  if (!encoding) throw new VerbRefusal('Markdown input is not supported for this verb');
  const match = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(source);
  if (!match || match.index !== 0) throw new VerbRefusal('Markdown input requires opening and closing --- front matter delimiters');
  const document = parseDocument(match[1], { schema: 'core', version: '1.2', prettyErrors: false, logLevel: 'silent' });
  if (document.errors.length || document.warnings.length || !isMap(document.contents)) throw new VerbRefusal('Invalid YAML front matter; supply a scalar mapping');
  if (document.contents.tag) throw new VerbRefusal('Explicit YAML tags are not allowed in front matter');
  const result: Record<string, unknown> = Object.create(null);
  for (const { key, value } of document.contents.items) {
    if (!isScalar(key) || typeof key.value !== 'string' || !isScalar(value)) throw new VerbRefusal('Front matter keys must be strings and values must be scalars');
    if (key.tag || value.tag) throw new VerbRefusal('Explicit YAML tags are not allowed in front matter');
    result[key.value] = value.value;
  }
  if (Object.hasOwn(result, encoding.bodyField)) throw new VerbRefusal('Body field must appear only in the Markdown body');
  result[encoding.bodyField] = source.slice(match[0].length);
  return result;
}
