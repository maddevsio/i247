import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { schemaDocument } from '../../src/cli/command-schema.js';
import { taskText } from '../../src/task/task-template.js';
import { taskHeadings } from '../../src/config/task-headings.js';

type Draft = { id: string; request: { text: string; parent: string; state: string } };
const { issues } = JSON.parse(readFileSync('docs/go-migration-issues.json', 'utf8')) as { issues: Draft[] };
const schema = z.fromJSONSchema(schemaDocument('task-new').input);

it.each(issues)('validates $id with the task-new schema and owning template parser', ({ request }) => {
  expect(schema.safeParse(request).success).toBe(true);
  expect(taskText(request.text, taskHeadings({}), undefined, 'quick')).toBe(request.text.trim());
  expect(request.text.trim().split('\n').at(-1)).toBe(
    '- [ ] **AC-03** — make quick and CI check green on the head SHA; independent review',
  );
  expect(request.text).not.toContain('Found in:');
  expect(request.parent).toBe('#536');
  expect(request.state).toBe('backlog');
});
