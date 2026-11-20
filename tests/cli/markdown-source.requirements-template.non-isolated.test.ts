import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { requirementsText } from '../../src/cli/markdown-source.js';
import { requirements } from '../../src/publication/github-requirements.js';

const template = readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8');
const canonical = template.slice(template.indexOf('## Problem / goal')).trim();

it('hashes only the four sections, ignoring external text and managed sections', () => {
  const extra = '## Operational notes\nStatus and tool output.\n';
  expect(requirementsText(`Header table\n${canonical}\n\n${extra}`)).toBe(canonical);
  const between = canonical.replace('## In scope', `${extra}\n## In scope`);
  expect(requirements(between)).toEqual(requirements(canonical));
  for (const name of ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria']) {
    expect(requirements(canonical.replace(`## ${name}\n`, `## ${name}\nChanged bytes.\n`)).hash).not.toBe(requirements(canonical).hash);
  }
  expect(requirementsText(`${canonical}\n\n# Appendix\nOther text`)).toBe(canonical);
});

it('keeps nested headings, fenced and commented heading examples inside section text', () => {
  const nested = '\n### Detail\nText\n```md\n## Other\n```\n<!--\n## Other\n-->\n';
  const body = canonical.replace('## In scope', `${nested}\n## In scope`);
  expect(requirementsText(body)).toBe(body);
  expect(requirementsText(canonical.replace('## In scope', '## In scope\r'))).toContain('## In scope\r');
  expect(() => requirementsText(canonical + '\n## In scope\nDuplicate')).toThrow('ambiguous template');
  expect(() => requirementsText('## Problem / goal\nOnly goal')).toThrow('Incomplete');
});
