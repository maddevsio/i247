import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { parse } from 'yaml';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { repository } from '../../src/release/version.ts';
import { api, github } from '../../tools/release/github.ts';

vi.mock('../../tools/release/github.ts');
const rest = vi.mocked(api);
const download = vi.mocked(github);
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const sha = 'a'.repeat(40);
const later = 'b'.repeat(40);
const version = '1.2.3';
const tag = `v${version}`;
const tagRef = { object: { type: 'commit', sha } };
const release = { id: 19, draft: false, tag_name: tag, body: `Source SHA: ${sha}\n` };
const archive = 'controlled archive';
const installer = 'controlled installer';
const artifacts = {
  'i247.tgz': archive,
  'i247.tgz.sha256': `${hash(archive)}  i247.tgz\n`,
  'release.json': JSON.stringify({ sha, version, artifact: 'i247.tgz', sha256: hash(archive),
    installer: { protocol: 1, sha256: hash(installer) } }),
  'install-i247.sh': installer,
};
const entries = Object.entries(artifacts);
let fixture: ReturnType<typeof temporaryDirectory>;
let destination: string;

function downloadAssets(assets: Array<[string, string]>) {
  download.mockImplementation(() => {
    for (const [name, contents] of assets) writeFileSync(join(destination, name), contents);
    return '';
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  fixture = temporaryDirectory('i247-attest-test-');
  destination = join(fixture.path, 'published');
  vi.stubEnv('GITHUB_SHA', sha);
  vi.spyOn(process, 'argv', 'get').mockReturnValue([
    'node', 'attest-inputs.ts', destination, sha, version, String(release.id),
    JSON.stringify(entries.map(([, contents]) => hash(contents))),
  ]);
  rest.mockReturnValueOnce(tagRef).mockReturnValueOnce(release);
  downloadAssets(entries);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fixture.remove();
});

test('downloads and checks each exact published asset in a fresh directory', async () => {
  await import('../../tools/release/attest-inputs.ts');
  expect(rest.mock.calls).toEqual([[`git/ref/tags/${tag}`], [`releases/tags/${tag}`]]);
  expect(download).toHaveBeenCalledWith('release', 'download', tag, '--repo', repository, '--dir', destination,
    ...entries.flatMap(([name]) => ['--pattern', name]));
  expect(readdirSync(destination).sort()).toEqual(Object.keys(artifacts).sort());
});

test('refuses a later workflow revision before querying the release', async () => {
  vi.stubEnv('GITHUB_SHA', later);
  await expect(import('../../tools/release/attest-inputs.ts')).rejects.toThrow('differs from checked release source');
  expect(rest).not.toHaveBeenCalled();
});

test.each([{ type: 'tag', sha }, { type: 'commit', sha: later }])('refuses a nonmatching direct tag %j', async object => {
  rest.mockReset().mockReturnValueOnce({ object });
  await expect(import('../../tools/release/attest-inputs.ts')).rejects.toThrow('does not point directly');
  expect(download).not.toHaveBeenCalled();
});

test.each([{ id: 20 }, { draft: true }, { tag_name: 'v1.2.4' }, { body: null }, { body: `Source SHA: ${later}` }])(
  'refuses a different or unpublished release %j', async mismatch => {
    rest.mockReset().mockReturnValueOnce(tagRef).mockReturnValueOnce({ ...release, ...mismatch });
    await expect(import('../../tools/release/attest-inputs.ts')).rejects.toThrow('Published release identity');
    expect(download).not.toHaveBeenCalled();
  },
);

test.each(Object.keys(artifacts))('refuses missing %s', async missing => {
  downloadAssets(entries.filter(([name]) => name !== missing));
  await expect(import('../../tools/release/attest-inputs.ts')).rejects.toThrow(missing);
});

test.each(Object.keys(artifacts))('refuses modified %s', async modified => {
  const message = modified === 'release.json' ? 'validated package' : 'approved revision';
  downloadAssets(entries.map(([name, contents]) => [name, name === modified ? `${contents}\n` : contents]));
  await expect(import('../../tools/release/attest-inputs.ts')).rejects.toThrow(message);
});

test('limits attestation to published runs and signs only the four checked downloads', () => {
  type Job = {
    permissions?: Record<string, string>;
    if?: string;
    needs?: string[];
    outputs?: Record<string, string>;
    steps: Array<{ run?: string; if?: string }>;
  };
  const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8')) as {
    permissions: Record<string, string>;
    jobs: Record<'attest' | 'publish' | 'package' | 'resolve', Job>;
  };
  const { attest, publish, package: pack, resolve } = workflow.jobs;
  expect(workflow.permissions).toEqual({ contents: 'read' });
  expect(resolve.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' });
  expect(pack.permissions).toBeUndefined();
  expect(pack.if).toBe("needs.resolve.outputs.sha != ''");
  expect(publish.permissions).toEqual({ contents: 'write' });
  expect(publish.needs).toEqual(['resolve', 'package']);
  expect(publish.outputs?.['release-id']).toBe('${{ steps.publish.outputs.release-id }}');
  expect(attest).toMatchObject({
    needs: ['resolve', 'publish'], if: "needs.publish.outputs.release-id != ''",
    'runs-on': 'ubuntu-latest', permissions: { contents: 'read', 'id-token': 'write', attestations: 'write' },
  });
  expect(attest.steps[2].run).toContain('tools/release/attest-inputs.ts "$RUNNER_TEMP/i247-published"');
  expect(attest.steps[3]).toEqual({
    uses: 'actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6',
    with: {
      'subject-path': entries.map(([name]) => `\${{ runner.temp }}/i247-published/${name}\n`).join(''),
      'push-to-registry': false,
      'create-storage-record': false,
    },
  });
  expect(attest.steps[4].if).toBe('failure()');
});
