import { expect, it, onTestFinished } from 'vitest';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeRuntimeSha, loadedRuntime } from '../../src/runtime/loaded-runtime.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('distinguishes a build stamp from the selected installed release identity', () => {
  const temp = temporaryDirectory('loaded-runtime-');
  onTestFinished(temp.remove);
  const release = join(temp.path, 'release-built');
  mkdirSync(join(release, 'dist'), { recursive: true });
  const sha = 'a'.repeat(40);
  expect(loadedRuntime(release)).toBeUndefined();
  writeFileSync(join(release, 'dist/.build-stamp.json'), JSON.stringify({ sha }));
  expect(loadedRuntime(release)).toEqual({ sha, root: temp.path, activeAtStartup: false });
  expect(activeRuntimeSha(temp.path)).toBeUndefined();
  symlinkSync(release, join(temp.path, 'current'));
  expect(activeRuntimeSha(temp.path)).toBeUndefined();
  writeFileSync(join(release, '.verified-runtime.json'), JSON.stringify({ sha }));
  expect(loadedRuntime(release)).toMatchObject({ sha, activeAtStartup: true });
  expect(activeRuntimeSha(temp.path)).toBe(sha);
  writeFileSync(join(release, '.verified-runtime.json'), '{"sha":"invalid"}');
  expect(activeRuntimeSha(temp.path)).toBeUndefined();
});
