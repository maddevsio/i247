import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { scopedConfigFile } from '../fixtures/fixture.js';

const fixture = scopedConfigFile();

it('executes the public launcher bootstrap from source', () => {
  const text=execFileSync('bin/i247',['briefing','--config',fixture.path,'--format','json','--role','implementer','--project','example'],{encoding:'utf8', timeout: 30000});
  expect(JSON.parse(text).commands).toContainEqual(expect.objectContaining({command:'i247 task-start'}));
  expect(()=>execFileSync('bin/i247',['briefing','--config',fixture.path,'--format','json','--role','','--project','example'],{stdio:'pipe', timeout: 30000})).toThrow();
  expect(()=>execFileSync('bin/i247',['briefing','--config',fixture.path,'--format','json','--role','reviewer','--project',''],{stdio:'pipe', timeout: 30000})).toThrow();
}, 60000);
