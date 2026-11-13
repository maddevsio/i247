import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configSchema } from '../config/config.js';
import { defaultPolicy } from '../config/policy.js';
import { jsonBlock, referencePage } from './reference-format.js';

export function configurationReference(root: string): string {
  const content = ['The input schema contains shipped fields, defaults, enums and local bounds.',
    'Cross-field and filesystem validation still belongs to the linked configuration implementation.',
    'This JSON schema does not replace those checks or describe command lifecycle behavior.',
    '', '## Input schema', '', jsonBlock(z.toJSONSchema(configSchema, { io: 'input' })),
    '', '## Operating defaults', '', jsonBlock(defaultPolicy),
    '', '## Factory example', '', '```yaml', readFileSync(join(root, 'examples/factory.yaml'), 'utf8').trimEnd(), '```'];
  return referencePage(root, 'Configuration fields and examples',
    ['src/config/config.ts', 'src/config/policy.ts', 'examples/factory.yaml'], content.join('\n'));
}
