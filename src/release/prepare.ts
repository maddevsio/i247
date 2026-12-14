import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as command } from '../../scripts/build/launcher-state.mjs';
import { github, pages } from './github.ts';
import { isReleaseTag, releaseVersion, repository } from './version.ts';

const releaseBranchShaLength = 12;
const root = process.cwd();
const worktree = mkdtempSync(join(tmpdir(), 'i247-release-'));
const run = (cmd: string, ...args: string[]) => command(root, cmd, args).trim();

type Release = { draft: boolean; prerelease: boolean; tag_name: string; published_at: string };

function changeBase(): string {
  const latest = pages<Release>('releases?per_page=100')
    .filter(release => !release.draft && !release.prerelease && isReleaseTag(release.tag_name))
    .sort((left, right) => right.published_at.localeCompare(left.published_at))[0];
  if (!latest) return 'origin/main';
  run('git', 'fetch', '--no-tags', 'origin', `refs/tags/${latest.tag_name}`);
  return run('git', 'rev-parse', 'FETCH_HEAD^{commit}');
}

try {
  const origin = run('git', 'remote', 'get-url', '--push', 'origin');
  if (!['https://github.com/', 'git@github.com:', 'ssh://git@github.com/'].some(prefix =>
    origin === `${prefix}${repository}` || origin === `${prefix}${repository}.git`)) {
    throw new Error(`Origin push URL must point to ${repository}`);
  }
  run('git', 'fetch', '--no-tags', 'origin', 'main', 'dev');
  const dev = run('git', 'rev-parse', 'origin/dev');
  const tags = run('git', 'ls-remote', '--tags', '--refs', 'origin').split('\n')
    .filter(Boolean).map(line => line.split('refs/tags/')[1]);
  const baseline = (JSON.parse(run('git', 'show', `${dev}:package.json`)) as { version: string }).version;
  const version = releaseVersion(baseline, tags, process.env.I247_RELEASE_VERSION);
  if (tags.includes(`v${version}`)) throw new Error(`Release tag v${version} already exists`);
  const branch = `release/${version}-${dev.slice(0, releaseBranchShaLength)}`;
  const notes = run('git', 'log', '--format=- %s (%h)', `${changeBase()}..${dev}`);
  const manifest = `# i247 v${version}\n\nIntegration SHA: ${dev}\n\n## Changes\n\n${notes}\n\n## Incompatible changes and migration\n\nReview the changes and replace this placeholder with migration instructions or “None”.\n`;
  run('git', 'worktree', 'add', '--detach', worktree, dev);
  try {
    const exec = (cmd: string, ...args: string[]) => command(worktree, cmd, args);
    exec('npm', 'version', version, '--no-git-tag-version', '--ignore-scripts', '--allow-same-version');
    writeFileSync(join(worktree, 'RELEASE.md'), manifest);
    exec('git', 'add', 'package.json', 'package-lock.json', 'RELEASE.md');
    exec('git', 'commit', '-m', `Prepare i247 v${version}`);
    exec('git', 'push', 'origin', `HEAD:refs/heads/${branch}`);
    console.log(github('pr', 'create', '--repo', repository, '--base', 'main', '--head', branch,
      '--title', `Release i247 v${version}`, '--body-file', join(worktree, 'RELEASE.md')));
  } finally {
    run('git', 'worktree', 'remove', '--force', worktree);
  }
} finally {
  rmSync(worktree, { recursive: true, force: true });
}
