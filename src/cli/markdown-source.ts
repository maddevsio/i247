import { InvalidIssueRequirements, templateRequirements } from '../task/template-requirements.ts';
import { maskComments } from './markdown-comments.ts';
export { maskComments } from './markdown-comments.ts';

import { markdownLines, managedSection } from './markdown-structure.ts';
export { markdownLines, managedSection } from './markdown-structure.ts';

const issueMarkup = [
  ['<!-- project-24-7:metadata:start -->', '<!-- project-24-7:metadata:end -->'],
  ['<!-- project-24-7:execution:start -->', '<!-- project-24-7:execution:end -->'],
  ['<!-- project-24-7:issue-readiness:start -->', '<!-- project-24-7:issue-readiness:end -->'],
];
const issueAnchor = /^<!-- project-24-7:issue-records:v1 [a-f\d]{64} -->\r?\n/;

/** Remove only factory projections, leaving human text for admission validation. */
export function unmanagedIssueText(body: string): string {
  for (const [start, end] of issueMarkup) {
    const section = managedSection(body, start, end);
    if (section) body = body.slice(0, section.start) + body.slice(section.end);
  }
  return body.replace(issueAnchor, '');
}

/** An authorized prose edit preserves historical markup as opaque text until SUP removes it. */
export function retainIssueMarkup(body: string, prose: string) {
  const sections = issueMarkup.flatMap(([start, end]) => managedSection(body, start, end) ?? []).sort((a, b) => a.start - b.start);
  if (sections.some((section, index) => index > 0 && sections[index - 1].end > section.start)) throw new InvalidIssueRequirements('Overlapping managed sections');
  const archive = sections.map(section => body.slice(section.start, section.end));
  return (issueAnchor.exec(body)?.[0] ?? '') + [...archive, prose].join('\n\n');
}

export class MissingConfiguredTaskSections extends InvalidIssueRequirements {}

/** Prefer template requirement sections; retain legacy extraction for older issue formats. */
export function requirementsText(body: string, sections?: string[]): string {
  body = unmanagedIssueText(body);
  const lines = markdownLines(maskComments(body));
  const template = templateRequirements(body, lines, sections);
  if (template !== null) return template;
  if (sections) throw new MissingConfiguredTaskSections(`Issue lacks configured task sections; expected headings: ${sections.map(name => `## ${name}`).join(", ")}`);
  const headings = lines.filter(item => !item.code && /^## (?:Outcome(?: and problem)?|Problem and bounded result)[ \t]*\r?$/.test(item.line));
  if (headings.length === 0) {
    // Managed views add surrounding separators; they must not change the snapshot.
    body = body.trim();
    if (!body) throw new InvalidIssueRequirements('Issue lacks canonical requirements or non-empty body; unknown');
    return body;
  }
  if (headings.length !== 1) throw new InvalidIssueRequirements('Ambiguous canonical requirements heading');
  if (/^## (?:Outcome|Problem and bounded result)[ \t]*\r?$/.test(headings[0].line)) {
    const content = maskComments(body.slice(headings[0].offset + headings[0].line.length));
    const next = markdownLines(content).find(item => !item.code && /^ {0,3}#{1,6}(?:[ \t]+|\r?$)/.test(item.line));
    if (!content.slice(0, next?.offset).trim()) throw new InvalidIssueRequirements('Issue lacks outcome requirements; unknown');
  }
  return body.slice(headings[0].offset);
}
