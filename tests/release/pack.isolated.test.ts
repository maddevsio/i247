import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';

import { stagePackage } from '../../tools/package/package-stage.ts';

vi.mock('../../tools/package/package-stage.ts');
vi.mock('../../scripts/build/launcher-state.mjs');
const command = vi.mocked(run);
const sha = 'f'.repeat(40);
const version = '0.1.4';
let scratch: string;
let source: string;
let output: string;

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  scratch = mkdtempSync(join(tmpdir(), 'i247-pack-test-'));
  source = join(scratch, 'source');
  output = join(scratch, 'output');
  mkdirSync(source);
  mkdirSync(join(source, 'scripts'));
  writeFileSync(join(source, 'scripts/install-i247.sh'), '#!/bin/bash\n@I247_RELEASE_PINS@\n');
  writeFileSync(join(source, 'package.json'), JSON.stringify({ version }));
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'pack.ts', source, output, sha, version]);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

function pack(stamp: string, manifest = { name: 'i247', version }) {
  command.mockReturnValueOnce(sha).mockReturnValueOnce('').mockReturnValueOnce(JSON.stringify({ sha: stamp })).mockReturnValueOnce(JSON.stringify(manifest));
  vi.mocked(stagePackage).mockImplementation(() => {
    const archive = join(output, 'i247-0.1.4.tgz');
    writeFileSync(archive, 'test archive');
    return archive;
  });
}

test('packages the selected revision and records the archive digest and exact pins', async () => {
  pack(sha);
  await import('../../tools/release/pack.ts');
  expect(stagePackage).toHaveBeenCalledWith(source, output, sha);
  expect(command.mock.calls).toEqual([
    [source, 'git', ['rev-parse', 'HEAD']],
    [source, 'git', ['status', '--porcelain']],
    [source, 'tar', ['-xOzf', join(output, 'i247-0.1.4.tgz'), 'package/dist/release.json']],
    [source, 'tar', ['-xOzf', join(output, 'i247-0.1.4.tgz'), 'package/package.json']],
  ]);
  expect(readFileSync(join(output, 'i247.tgz'), 'utf8')).toBe('test archive');
  const sha256 = 'c9ef77cdc211a9e6c2a32876ef36d52cfa61c7a42193d9c2198be8957d60de81';
  expect(readFileSync(join(output, 'install-i247.sh'), 'utf8')).toBe(`#!/bin/bash\n${version} ${sha} ${sha256}\n`);
  const metadata: unknown = JSON.parse(readFileSync(join(output, 'release.json'), 'utf8'));
  const installerDigest = createHash('sha256').update(readFileSync(join(output, 'install-i247.sh'))).digest('hex');
  expect(metadata).toEqual({ version, sha, artifact: 'i247.tgz', sha256, installer: { protocol: 1, sha256: installerDigest } });
  expect(readFileSync(join(output, 'i247.tgz.sha256'), 'utf8')).toBe(`${sha256}  i247.tgz\n`);
});

test.each([['main', version], [sha, '0.2.0']])('refuses unapproved SHA or version %s %s', async (head, actual) => {
  command.mockReturnValue(head);
  writeFileSync(join(source, 'package.json'), JSON.stringify({ version: actual }));
  await expect(import('../../tools/release/pack.ts')).rejects.toThrow('approved revision and version');
  expect(command).toHaveBeenCalledTimes(1);
});

test('refuses an artifact with inconsistent source metadata', async () => {
  pack('wrong-sha');
  await expect(import('../../tools/release/pack.ts')).rejects.toThrow('wrong source SHA');
});

test.each([{ name: 'other', version }, { name: 'i247', version: '0.2.0' }])('rejects incorrect archive identity %o', async manifest => {
  pack(sha, manifest);
  await expect(import('../../tools/release/pack.ts')).rejects.toThrow('wrong name or version');
});

test('refuses a checkout with unpublished changes', async () => {
  command.mockReturnValueOnce(sha).mockReturnValueOnce(' M README.md');
  await expect(import('../../tools/release/pack.ts')).rejects.toThrow('clean source checkout');
  expect(stagePackage).not.toHaveBeenCalled();
});
