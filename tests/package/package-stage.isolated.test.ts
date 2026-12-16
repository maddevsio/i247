import { mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { stagePackage } from '../../tools/package/package-stage.ts';
import { sourceInventory } from '../../tools/package/package-policy.ts';
import { checkArchive } from '../../tools/package/package-archive.ts';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('../../scripts/build/launcher-state.mjs');
const command = vi.mocked(run);
const sha = 'f'.repeat(40);
const readme = '[Runtime](docs/harness-runtime.md#project-update-and-client-packages) [MIT](LICENSE) [Home](https://example.com)';
const pinned = readme.replace('](docs/', `](https://github.com/maddevsio/i247/blob/${sha}/docs/`);
let temp: ReturnType<typeof temporaryDirectory>;
let source: string;
let output: string;

function write(root: string, path: string, content = '') {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  vi.resetAllMocks();
  temp = temporaryDirectory('package-stage-');
  source = join(temp.path, 'source');
  output = join(temp.path, 'output');
  mkdirSync(output);
  write(source, 'README.md', readme);
  write(source, 'package.json', readFileSync('package.json', 'utf8'));
  write(source, 'package-lock.json', JSON.stringify({ packages: {
    '': {}, 'node_modules/yaml': {}, 'node_modules/tsx': { dev: true },
    'node_modules/optional': { optional: true },
  } }));
  for (const path of ['LICENSE', 'bin/i247.mjs', 'i247.bootstrap.yaml', 'scripts/build/build.mjs', 'scripts/build/launcher-state.mjs']) write(source, path);
});

afterEach(() => temp.remove());

function list(paths: string[]) {
  command.mockReturnValueOnce(paths.map(path => `package/${path}\n`).join(''))
    .mockReturnValueOnce('-rw-r--r--\n'.repeat(paths.length)).mockReturnValueOnce(pinned);
}

test.each(['release', 'source'] as const)('packs a lean %s archive and pins README links without rewriting source', origin => {
  command.mockReturnValueOnce('').mockImplementationOnce((_cwd: string, _cmd: string, args: string[]) => {
    write(dirname(args.at(-1)!), 'dist/main.js');
    return '';
  }).mockImplementationOnce((root: string) => {
    expect(readFileSync(join(root, 'package/README.md'), 'utf8')).toBe(pinned);
    expect(readFileSync(join(root, 'package/dist/release.json'), 'utf8')).toBe(JSON.stringify({ sha, origin }));
    expect(readFileSync(join(root, 'package/package-lock.json'), 'utf8')).toBe(readFileSync(join(source, 'package-lock.json'), 'utf8'));
    return '';
  });
  list([...sourceInventory(source), 'dist/main.js', 'dist/release.json']);
  const packed = origin === 'release' ? stagePackage(source, output, sha) : stagePackage(source, output, sha, origin);
  expect(packed).toBe(join(output, 'i247-package.tgz'));
  expect(readdirSync(output)).toEqual([]);
  expect(readFileSync(join(source, 'README.md'), 'utf8')).toBe(readme);
});

test.each(['extra', 'missing', 'type', 'readme', 'valid'])('checks the exact archive inventory for %s', violation => {
  const excluded = [
    '.build-stamp.json', 'code-quality/report', 'npm-cache-scenarios.json',
  ];
  for (const path of excluded) write(source, `dist/${path}`);
  const retained = ['dist/quality/organisation.js', 'dist/release/version.js', 'dist/release.json'];
  for (const path of retained) write(source, path);
  const paths = [...sourceInventory(source), ...retained];
  if (violation === 'extra') paths.push('node_modules/yaml/index.js');
  if (violation === 'missing') paths.splice(paths.indexOf('dist/release.json'), 1);
  if (violation === 'type') {
    command.mockReturnValueOnce(paths.map(path => `package/${path}`).join('\n'))
      .mockReturnValueOnce(`l\n${'-\n'.repeat(paths.length - 1)}`);
  } else if (violation === 'readme') {
    command.mockReturnValueOnce(paths.map(path => `package/${path}`).join('\n'))
      .mockReturnValueOnce('-\n'.repeat(paths.length)).mockReturnValueOnce(readme);
  } else list(paths);
  if (violation === 'valid') {
    expect(() => checkArchive(source, 'fake.tgz', source, sha)).not.toThrow();
    return;
  }
  const expected = {
    extra: 'node_modules/yaml/index.js', missing: 'dist/release.json', type: paths[0], readme: 'README.md',
  }[violation];
  expect(() => checkArchive(source, 'fake.tgz', source, sha)).toThrow(expected);
});

test.each([
  ['node_modules', 'directory'],
  ['node_modules/yaml/index.js', 'file'],
  ['dist/runtime/node_modules', 'directory'],
  ['dist/runtime/node_modules/yaml/index.js', 'file'],
])('rejects the actual archive dependency member %s even under an inventoried build path', async (path, type) => {
  const { run: execute } = await vi.importActual<typeof import('../../scripts/build/launcher-state.mjs')>('../../scripts/build/launcher-state.mjs');
  command.mockImplementation(execute);
  write(source, 'dist/release.json');
  const member = `package/${path}`;
  if (type === 'directory') mkdirSync(join(output, member), { recursive: true });
  else write(output, member);
  if (path.startsWith('dist/') && type === 'file') write(source, path);
  const artifact = join(output, 'injected.tgz');
  execute(output, 'tar', ['-czf', artifact, member]);
  const name = type === 'directory' ? `${member}/` : member;
  expect(() => checkArchive(source, artifact, source, sha)).toThrow(
    `Unexpected bundled dependency archive member: ${name}`,
  );
});

test('checks a source checkout before build and reports unexpected nested files', () => {
  expect(sourceInventory(source)).toContain('i247.bootstrap.yaml');
  write(source, 'scripts/build/nested/extra.mjs');
  expect(() => sourceInventory(source)).toThrow('scripts/build/nested/extra.mjs');
});

test.each([
  ['files', ['bin/*'], 'bin/*'],
  ['files', ['tools/'], 'tools/'],
  ['files', undefined, 'missing files array'],
  ['files', [], 'Missing package.json#files rule'],
  ['bin', undefined, 'package.json#bin'],
  ['bin', { i247: 'bin/i247.mjs', extra: 'other' }, 'package.json#bin'],
  ['main', 'nested/extra.js', 'nested/extra.js'],
  ['browser', 'nested/adapter.js', 'nested/adapter.js'],
  ['bundleDependencies', false, 'bundleDependencies'],
  ['bundledDependencies', true, 'bundleDependencies'],
])('rejects widened or incomplete package selection %s: %j', (key, value, error) => {
  const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as Record<string, unknown>;
  manifest[key] = value;
  write(source, 'package.json', JSON.stringify(manifest));
  expect(() => sourceInventory(source)).toThrow(error);
});

test('allows the checkout launcher symlink and refuses other links under the launcher directory', () => {
  symlinkSync('i247.mjs', join(source, 'bin/i247'));
  expect(sourceInventory(source)).not.toContain('bin/i247');
  symlinkSync('i247.mjs', join(source, 'bin/extra'));
  expect(() => sourceInventory(source)).toThrow('Unexpected package input type: bin/extra');
});

test('refuses an implicitly selected extra README and a missing required source', () => {
  write(source, 'README.fr.md');
  expect(() => sourceInventory(source)).toThrow('README.fr.md');
  rmSync(join(source, 'README.fr.md'));
  rmSync(join(source, 'LICENSE'));
  expect(() => sourceInventory(source)).toThrow('Expected regular package file: LICENSE');
});
