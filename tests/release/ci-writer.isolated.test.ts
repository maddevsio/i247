import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { releaseCiWriter } from '../../src/release/ci-writer.ts';

vi.mock('../../scripts/build/launcher-state.mjs');
const sha = 'a'.repeat(40);
let runtime: string;

beforeEach(() => {
  vi.resetAllMocks();
  runtime = mkdtempSync(join(tmpdir(), 'release-ci-writer-'));
});

afterEach(() => rmSync(runtime, { recursive: true, force: true }));

function pointer(name: string, marker?: string) {
  const root = join(runtime, `source-${name}`);
  mkdirSync(root);
  if (marker !== undefined) writeFileSync(join(root, '.verified-runtime.json'), JSON.stringify({ sha: marker }));
  symlinkSync(root, join(runtime, name));
  return root;
}

test('selects a compatible retained writer behind an active client package', () => {
  pointer('current');
  const root = pointer('previous', sha);
  vi.mocked(run).mockReturnValueOnce(sha).mockReturnValueOnce('').mockReturnValueOnce('');
  expect(releaseCiWriter(runtime)).toEqual({ root, sha, entry: join(root, 'src/release/ci-main.ts') });
});

test.each([
  ['abbreviated', 'a', 'a', ''], ['mismatched', 'b'.repeat(40), sha, ''], ['dirty', sha, sha, 'modified'],
  ['prior release', sha, sha, ''],
])('refuses %s source as the writer', (kind, marker, head, dirty) => {
  pointer('current', marker);
  vi.mocked(run).mockReturnValueOnce(head).mockReturnValueOnce(dirty);
  if (kind === 'prior release') vi.mocked(run).mockImplementationOnce(() => { throw new Error('path absent'); });
  expect(() => releaseCiWriter(runtime)).toThrow('No verified source writer');
});
