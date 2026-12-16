import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';

const [head, base, merge] = ['a', 'b', 'c'].map(character => character.repeat(40));
const repository = 'maddevsio/i247';

function writeTransportFixtures(bin: string) {
  writeFileSync(join(bin, 'git'), `#!/bin/sh
case "$*" in
  'ls-remote https://github.com/${repository}.git refs/pull/123/merge')
    printf '%s\\t%s\\n' '${merge}' 'refs/pull/123/merge' ;;
  '--no-optional-locks rev-parse HEAD'|'--no-optional-locks status --porcelain --untracked-files=no'|\\
  '--no-optional-locks ls-tree --name-only HEAD -- tools/release/ci-main.ts src/release/ci-main.ts'|\\
  'rev-parse HEAD'|'status --porcelain --untracked-files=no')
    exec "$RELEASE_FIXTURE_GIT" "$@" ;;
  *) touch "$RELEASE_FIXTURE_UNEXPECTED"; exit 1 ;;
esac
`, { mode: 0o755 });
  const pull = { number: 123, state: 'open', mergeable: true, merge_commit_sha: merge,
    head: { sha: head, ref: 'release/0.1.0-0123456789ab', repo: { full_name: repository } },
    base: { sha: base, ref: 'main', repo: { full_name: repository } } };
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  'api --hostname github.com repos/${repository}/pulls/123 --include')
    echo '${JSON.stringify(pull)}' ;;
  'api --hostname github.com repos/${repository}/pulls/123/files?per_page=100 '*)
    echo '{"filename":"RELEASE.md","status":"added"}' ;;
  'api --hostname github.com repos/${repository}/branches/main --include')
    echo '{"commit":{"sha":"${base}"}}' ;;
  'api --hostname github.com repos/${repository}/commits/${merge} --include')
    echo '{"sha":"${merge}","parents":[{"sha":"${base}"},{"sha":"${head}"}]}' ;;
  *) touch "$RELEASE_FIXTURE_UNEXPECTED"; exit 1 ;;
esac
`, { mode: 0o755 });
}

test.each(['tools/release/ci-main.ts', 'src/release/ci-main.ts'])(
  'make release preview preserves the index and refuses tracked changes for %s', entry => {
  const fixture = mkdtempSync(join(realpathSync(tmpdir()), 'release-ci-preview-'));
  try {
    const writer = join(fixture, 'writer');
    const bin = join(fixture, 'bin');
    mkdirSync(join(writer, dirname(entry)), { recursive: true });
    mkdirSync(bin);
    const git = (...args: string[]) => run(writer, 'git', args).trim();
    git('init', '--quiet');
    writeFileSync(join(writer, entry), '// Verified entrypoint fixture\n');
    git('add', entry);
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '-m', 'Fixture');
    const sha = git('rev-parse', 'HEAD');
    writeFileSync(join(writer, '.verified-runtime.json'), JSON.stringify({ sha }));
    symlinkSync(writer, join(fixture, 'current'));
    // Drop the cached stat information so a plain git status will refresh the index.
    git('read-tree', '--empty');
    git('read-tree', 'HEAD');
    const index = join(writer, '.git/index');
    const bytes = readFileSync(index);
    const before = statSync(index, { bigint: true });

    const gitPath = run(fixture, 'sh', ['-c', 'command -v git']).trim();
    writeTransportFixtures(bin);
    const unexpected = join(fixture, 'unexpected-operation');
    const preview = () => spawnSync('make', ['release', 'RELEASE_PR=123', `RUNTIME=${fixture}`, 'DRY_RUN=1'], {
      encoding: 'utf8', timeout: 10000,
      env: { ...process.env, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '', PATH: `${bin}:${process.env.PATH}`,
        XDG_CACHE_HOME: join(fixture, 'cache'), RELEASE_FIXTURE_GIT: gitPath, RELEASE_FIXTURE_UNEXPECTED: unexpected,
        GIT_OPTIONAL_LOCKS: '1' },
    });

    const result = preview();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ repository, pr: 123, target: 'main', head, base, merge,
      writer: { root: writer, sha, entry: join(writer, entry) } });
    expect(readFileSync(index).equals(bytes)).toBe(true);
    expect(statSync(index, { bigint: true }).mtimeNs).toBe(before.mtimeNs);

    writeFileSync(join(writer, entry), '// Changed writer fixture\n');
    const refused = preview();
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('No verified source writer');
    expect(() => statSync(unexpected)).toThrow();
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
