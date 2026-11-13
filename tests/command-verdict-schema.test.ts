import { z } from 'zod';
import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as schemas from '../src/command-schema.js';
import { runCli } from '../src/cli.js';
import { configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

it('emits and enforces configured verdict enums using trusted startup context', () => {
  const factory = configuration();
  factory.projects.example.githubReadiness!.decisions = { review: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Review', verdicts: { positive: 'ship', negative: 'block' }, required: 'all', kind: 'agent', guidance: 'code-review', humanHandoff: false } };
  const temp = temporaryDirectory('configured-schema-');
  try {
    const config = `${temp.path}/config.json`; writeFileSync(config, JSON.stringify(factory));
    for (const command of ['review', 'decide']) {
      const selectors = { config, project: 'example', role: 'reviewer', session: 'trusted' };
      let printed = ''; runCli([command, '--schema', '--config', config, '--project', 'example', '--role', 'reviewer'], text => { printed = text; });
      const schema = z.fromJSONSchema(JSON.parse(printed).input);
      for (const verdict of ['ship', 'block', 'approve', 'unexpected']) {
        const payload = { project: 'example', issue: '287', pr: '327', text: 'Evidence', verdict };
        const valid = ['ship', 'block'].includes(verdict);
        expect(schema.safeParse(payload).success).toBe(valid);
        expect(schemas.commandSchema(command, selectors).safeParse({ ...payload, ...selectors }).success).toBe(valid);
      }
    }
    expect(schemas.schemaDocument('decide', { project: 'missing' }, factory).input).toBeDefined();
    expect(schemas.schemaDocument('review', { project: 'example', role: 'missing' }, factory).input).toBeDefined();
    expect(schemas.schemaDocument('decide', { project: 'example' }, factory).input).toBeDefined();
  } finally { temp.remove(); }
});

