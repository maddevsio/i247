import { spawnSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { bootstrapFileMetadata } from '../../src/onboarding/bootstrap-transport.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('captures path metadata for a Makefile whose JSON response overflows the process buffer', () => {
  const fixture = temporaryDirectory('bootstrap-transport-');
  const gh = join(fixture.path, 'gh');
  writeFileSync(gh, `#!${process.execPath}
const [api, include, jq, expression, endpoint] = process.argv.slice(2);
if (api !== 'api' || !process.argv.at(-1).endsWith('/contents/Makefile?ref=main')) process.exit(2);
if (include === '--include' && jq === '--jq' && expression === '.path' && endpoint) {
  process.stdout.write('HTTP/2.0 200 OK\\nMakefile\\n');
} else {
  process.stdout.write(JSON.stringify({ path: 'Makefile', content: Buffer.alloc(903396).toString('base64') }));
}
`);
  chmodSync(gh, 0o755);
  vi.stubEnv('XDG_CACHE_HOME', fixture.path);
  vi.stubEnv('PATH', `${fixture.path}:${process.env.PATH}`);
  try {
    const endpoint = 'repos/team/target/contents/Makefile?ref=main';
    const get = spawnSync(gh, ['api', endpoint], { maxBuffer: 1048576 });
    expect(get.error).toMatchObject({ code: 'ENOBUFS' });
    expect(bootstrapFileMetadata(endpoint, fixture.path)).toMatchObject({
      status: 0,
      stdout: 'HTTP/2.0 200 OK\nMakefile\n',
    });
  } finally {
    vi.unstubAllEnvs();
    fixture.remove();
  }
});
