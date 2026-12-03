import { z } from 'zod';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const publicationEvent = z.object({ event: z.enum(['start', 'end']), pid: z.int(), at: z.number() });

it('serializes concurrent independent publishers and spaces starts after process exit', async () => {
  const directory = temporaryDirectory('github-publishers-');
  try {
    const script = directory.path + '/publisher.mjs';
    const events = directory.path + '/events';
    writeFileSync(script, `import { withGithubRequest } from ${JSON.stringify(pathToFileURL(resolve('src/github/github-limits.ts')).href)};
import { appendFileSync } from 'node:fs';
withGithubRequest({transport:'GraphQL', mutation:true, opaque:false, quotaFree:false}, 3000, () => {
 appendFileSync(${JSON.stringify(events)}, JSON.stringify({event:'start', pid:process.pid, at:Date.now()})+'\\n');
 Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);
 appendFileSync(${JSON.stringify(events)}, JSON.stringify({event:'end', pid:process.pid, at:Date.now()})+'\\n');
 return '{}';
});`);
    const publish = () => new Promise<void>((done, fail) => {
      const child = spawn(process.execPath, ['--no-warnings', script], { env: { ...process.env, XDG_CACHE_HOME: directory.path }, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('error', fail);
      child.on('close', code => code === 0 ? done() : fail(new Error(stderr)));
    });
    await Promise.all([publish(), publish()]);
    const rows = readFileSync(events, 'utf8').trim().split('\n').map(line => publicationEvent.parse(JSON.parse(line)));
    expect(rows.map(row => row.event)).toEqual(['start', 'end', 'start', 'end']);
    expect(rows[2].pid).not.toBe(rows[0].pid);
    expect(rows[2].at - rows[1].at).toBeGreaterThanOrEqual(1000);
  } finally { directory.remove(); }
});
