import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configurationReference } from './reference-config.js';
import { workflowReference } from './reference-workflow.js';

export function writeReferences(root: string): void {
  const pages = { configuration: configurationReference(root), workflow: workflowReference(root) };
  const destination = join(root, 'docs/reference');
  mkdirSync(destination, { recursive: true });
  for (const [name, content] of Object.entries(pages)) writeFileSync(join(destination, `${name}.md`), content);
}
