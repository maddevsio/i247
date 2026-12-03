import { expect, it } from 'vitest';
import { acceptanceCriteria, acEvidence, conciseProse } from '../../src/pr/pr-body-input.js';

it('extracts only the owning acceptance section and validates evidence', () => {
  expect(acceptanceCriteria('none')).toEqual([]);
  expect(acceptanceCriteria('## Acceptance criteria\n- [ ] **AC-01** — One\n- [x] **AC-02** — Two\n## Notes\n- [ ] **AC-03**')).toEqual(['AC-01', 'AC-02']);
  const row = { id: 'AC-01', status: 'verified', evidence: ['https://github.com/org/repo/actions/runs/1'], remaining: '' };
  expect(acEvidence.parse([row])).toEqual([row]);
  expect(acEvidence.safeParse([row, row]).success).toBe(false);
  expect(acEvidence.safeParse([{ ...row, evidence: [] }]).success).toBe(false);
  expect(acEvidence.safeParse([{ ...row, status: 'in-progress', evidence: [] }]).success).toBe(true);
});

it('bounds plain prose and abbreviates revisions', () => {
  expect(conciseProse('  Done  ', 8, 'Summary')).toBe('Done');
  expect(conciseProse('a'.repeat(40), 40, 'Notes')).toBe('aaaaaaa');
  expect(() => conciseProse('long', 3, 'Notes')).toThrow('Notes limit is 3');
  expect(() => conciseProse('## Heading', 40, 'Summary')).toThrow('plain prose');
  expect(() => conciseProse('<!-- hidden -->', 40, 'Summary')).toThrow('plain prose');
});

it.each(['  ## Extra section', 'Done.\n  ## Extra section', 'Done. ## Extra section', '<!-- unclosed', 'Done. <!-- unclosed', '##', 'Done.\n---', 'Done.\n  ==='])('rejects prose structure injection: %s', value => {
  expect(() => conciseProse(value, 600, 'Summary')).toThrow('plain prose without headings or HTML comments');
  expect(() => conciseProse(value, 400, 'Notes')).toThrow('plain prose without headings or HTML comments');
});
