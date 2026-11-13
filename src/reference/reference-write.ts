import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandReference } from './reference-commands.js';
import { configurationReference } from './reference-config.js';
import { workflowReference } from './reference-workflow.js';
import { moduleReference } from './reference-modules.js';

export function writeReferences(root: string): void {
  const pages = { commands: commandReference(root), configuration: configurationReference(root),
    workflow: workflowReference(root), implementation: moduleReference(root) };
  const destination = join(root, 'docs/reference');
  mkdirSync(destination, { recursive: true });
  for (const [name, content] of Object.entries(pages)) writeFileSync(join(destination, `${name}.md`), content);
}
