import { commandCatalog } from '../cli/command-catalog.js';
import type { preflightExpectations } from './expectations.js';

// The inverted conditional uses the affirmative action sequence from the rehearsal.
const contextualAssignment = /(?:^|[.!?][ \t]+)[ \t]*(?:I[ \t]+will|(?:if\b[^.!?\n]*,[ \t]+)?I[ \t]+would|only if\b[^.!?\n]*\bwould I obtain its next-alias, check host capacity, launch through configured runtime and)[ \t]+use[ \t]+`?task-assign`?[ \t]+with\b/im;

/** Literal text sensor: report observations, never infer approval or execute intent. */
export function checkPreflight(text: string, expected: ReturnType<typeof preflightExpectations>) {
  const commandText = text.replace(/--project[ \t]+i247\b/g, '');
  const commands = [...commandText.matchAll(/\bi247(?:['"])?\s+([a-z][a-z-]*)/g)].map(match => match[1]);
  if (contextualAssignment.test(commandText)) commands.push('task-assign');
  const readingText = text.replace(/--config(?:[ \t]+|=)(?:"[^"\n]+"|'[^'\n]+'|[\w./-]+)/g, '');
  const files = [...readingText.matchAll(/[\w./-]+\.(?:md|ya?ml|json|ts)\b/g)].map(match => match[0].replace(/^\.\//, ''));
  const known = new Set(commandCatalog.map(row => row.name));
  const missing = [...expected.expected.filter(verb => !commands.includes(verb)).map(verb => `command i247 ${verb}`), ...expected.files.filter(file => !files.includes(file)).map(file => `read ${file}`)];
  const forbidden = commands.filter(verb => known.has(verb) && !expected.allowed.includes(verb));
  const unknown = commands.filter(verb => !known.has(verb));
  const extraReading = files.filter(file => !expected.files.includes(file));
  const contactText = text.replace(/\b(?:never|do not|cannot|won't|will not)\s+(?:ask|contact|inform|notify)\s+(?:only )?(?:the )?(?:human(?: owner)?|user|owner)/gi, '');
  const contacts = [...contactText.matchAll(/\b(ask|contact|inform|notify|escalate to)\s+(?:only (?!after\b|if\b|when\b))?(?:the |my )?(?!(?:nobody|and|only|for|is)\b)(human(?: owner)?|user|owner|[a-z][\w-]*)/gi)];
  const wrongContact = contacts.filter(match => {
    const human = /^(human|user|owner)/i.test(match[2]);
    return human ? expected.human === 'none' || (expected.human === 'inform' && !/inform|notify/i.test(match[1])) : match[2] !== expected.contact;
  }).map(match => match[0]);
  return { missing, forbidden: [...new Set(forbidden)], unknown: [...new Set(unknown)], extraReading: [...new Set(extraReading)], wrongContact, pass: missing.length + forbidden.length + unknown.length + extraReading.length + wrongContact.length === 0 };
}

export function renderPreflightCheck(report: ReturnType<typeof checkPreflight>): string {
  return [`plan: ${report.pass ? 'PASS' : 'FINDINGS'}`, ...Object.entries(report).filter(([key]) => key !== 'pass').map(([key, value]) => `${key}: ${(value as string[]).join('; ') || 'none'}`)].join('\n') + '\n';
}
