import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { stagePackage } from '../../tools/package/package-stage.ts';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('../../scripts/build/launcher-state.mjs');
vi.mock('../../tools/package/package-stage.ts');
const sha = 'd'.repeat(40);
const version = '0.2.0';
const archive = 'package fixture';
let temp: ReturnType<typeof temporaryDirectory>;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  temp = temporaryDirectory('source-installer-');
  vi.spyOn(process, 'cwd').mockReturnValue(temp.path);
  writeFileSync(join(temp.path, 'package.json'), JSON.stringify({ version }));
});
afterEach(() => { vi.restoreAllMocks(); temp.remove(); });

function args(protocol = '1') {
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'installer', protocol, '/runtime', '/config', sha]);
}

test.each(['ready', 'failed'])('executes candidate preparation from the selected source: %s', async scenario => {
  args();
  let scratch = '';
  vi.mocked(stagePackage).mockImplementation((source, output, pin, origin) => {
    expect([source, pin, origin]).toEqual([temp.path, sha, 'source']);
    scratch = output;
    const artifact = join(output, 'candidate.tgz');
    writeFileSync(artifact, archive);
    return artifact;
  });
  const output = JSON.stringify({ sha, version, restartRequired: true });
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.mocked(run).mockReturnValueOnce(sha).mockReturnValueOnce('').mockReturnValueOnce('')
    .mockImplementationOnce((cwd, command, parameters) => {
      const digest = createHash('sha256').update(archive).digest('hex');
      expect([cwd, command, parameters]).toEqual([scratch, process.execPath,
        [join(scratch, 'package/dist/runtime/package-install-main.js'), join(scratch, 'candidate.tgz'),
          sha, digest, version, '/runtime', '/config']]);
      if (scenario === 'failed') throw new Error('candidate failed');
      return output;
    });
  const installer = import('../../tools/package/install-from-ref.ts');
  if (scenario === 'failed') await expect(installer).rejects.toThrow('candidate failed');
  else {
    await installer;
    expect(write).toHaveBeenCalledWith(output);
  }
  expect(existsSync(scratch)).toBe(false);
});

test.each(['protocol', 'wrong-sha', 'dirty'])('refuses a source installer invocation with %s', async scenario => {
  args(scenario === 'protocol' ? '2' : '1');
  vi.mocked(run).mockReturnValueOnce(scenario === 'wrong-sha' ? 'wrong' : sha).mockReturnValueOnce(' M package.json');
  await expect(import('../../tools/package/install-from-ref.ts')).rejects.toThrow(
    scenario === 'protocol' ? 'Unsupported i247 source installer protocol' : 'clean pinned checkout',
  );
  expect(stagePackage).not.toHaveBeenCalled();
});
