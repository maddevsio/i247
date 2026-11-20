import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { invokeMain } from '../fixtures/main-invoke.js';
import { scopedConfigFile } from '../fixtures/fixture.js';

const fixture = scopedConfigFile();

it('executes the public launcher bootstrap from source', async () => {
  const text=execFileSync('bin/i247',['briefing','--config',fixture.path,'--format','json','--role','implementer',],{encoding:'utf8', timeout: 30000});
  expect(JSON.parse(text)).toHaveProperty('commands', expect.arrayContaining([expect.objectContaining({ command: 'i247 task-start' })]));
  expect((await invokeMain(['briefing', '--config', fixture.path, '--format', 'json', '--role', ''])).status).toBe(2);
  expect((await invokeMain(['briefing', '--config', fixture.path, '--format', 'json', '--role', 'reviewer', '--project', 'example'])).status).toBe(2);
}, 60000);
