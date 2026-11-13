import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('executes the public launcher bootstrap from source', () => {
  const text=execFileSync('bin/i247',['briefing','--format','json','--role','implementer','--project','i247'],{encoding:'utf8', timeout: 30000});
  expect(JSON.parse(text).commands).toContainEqual(expect.objectContaining({command:'i247 task-start'}));
  expect(()=>execFileSync('bin/i247',['briefing','--format','json','--role','','--project','i247'],{stdio:'pipe', timeout: 30000})).toThrow();
  expect(()=>execFileSync('bin/i247',['briefing','--format','json','--role','reviewer','--project',''],{stdio:'pipe', timeout: 30000})).toThrow();
}, 60000);
