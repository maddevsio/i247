import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { referencePage } from './reference-format.js';

export function workflowReference(root: string): string {
  const workflow = readFileSync(join(root, '.github/workflows/check.yml'), 'utf8').trimEnd();
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  return referencePage(root, 'Check workflow and quality commands', ['.github/workflows/check.yml', 'package.json'],
    ['## Quality commands', '', '```json', JSON.stringify(pkg.scripts, null, 2), '```', '',
      '## Shipped workflow', '', 'The source below owns triggers, runner selection, concurrency, timeouts and artifact retention.',
      'Command observation and recovery details remain in the existing CI guides pending #287.', '', '```yaml', workflow, '```'].join('\n'));
}
