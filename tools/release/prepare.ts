import { withSelectedGithubIdentity } from '../../src/github/app-identity.ts';
import { appLogin } from '../../src/github/accounting.ts';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as command } from '../../scripts/build/launcher-state.mjs';
import { releaseChanges } from './changes.ts';
import { renderNotes } from './notes.ts';
import { github, pages } from './github.ts';
import { isReleaseTag, repository } from '../../src/release/version.ts';
import { releaseVersion } from './version.ts';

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

async function releaseProject() {
  if (!process.env.I247_GITHUB_IDENTITY && !process.env.I247_ENV_FILE) return;
  const { tsImport } = await import('tsx/esm/api');
  const module = await tsImport('../../src/config/tracked-config.ts', import.meta.url) as typeof import('../../src/config/tracked-config.ts');
  const project = module.readTrackedConfig(join(root, 'i247.yaml'));
  if (project.githubReadiness?.repository !== repository) throw new Error(`Release configuration must target ${repository}`);
  return project;
}

try { await withSelectedGithubIdentity(await releaseProject(), prepareRelease); }
finally { rmSync(worktree, { recursive: true, force: true }); }

function prepareRelease() {
  const origin = run('git', 'remote', 'get-url', '--push', 'origin');
  if (!['https://github.com/', 'git@github.com:', 'ssh://git@github.com/'].some(prefix =>
    origin === `${prefix}${repository}` || origin === `${prefix}${repository}.git`)) {
    throw new Error(`Origin push URL must point to ${repository}`);
  }
  run('git', 'fetch', '--no-tags', 'origin', 'main', 'dev');
  const dev = run('git', 'rev-parse', 'origin/dev');
  const preview = process.env.I247_RELEASE_NOTES_PREVIEW === '1';
  const version = preview ? undefined : preparedDevVersion(dev);
  const commits = run('git', 'rev-list', '--first-parent', `${changeBase()}..${dev}`).split('\n').filter(Boolean);
  const manifest = renderNotes(dev, releaseChanges(commits));
  if (version === undefined) console.log(manifest);
  else preparePull(dev, `release/${version}-${dev.slice(0, releaseBranchShaLength)}`, version, manifest);
}

function preparedDevVersion(dev: string) {
  const tags = run('git', 'ls-remote', '--tags', '--refs', 'origin').split('\n')
    .filter(Boolean).map(line => line.split('refs/tags/')[1]);
  const { version } = JSON.parse(run('git', 'show', `${dev}:package.json`)) as { version?: unknown };
  const selected = releaseVersion(version, tags, process.env.I247_RELEASE_VERSION);
  const lock = JSON.parse(run('git', 'show', `${dev}:package-lock.json`)) as {
    version?: unknown; packages?: Record<string, { version?: unknown }>;
  };
  if (lock.version !== selected || lock.packages?.['']?.version !== selected) {
    throw new Error('Commit matching versions in package.json and both package-lock.json version fields on dev before release preparation');
  }
  return selected;
}

function preparePull(dev: string, branch: string, version: string, manifest: string) {
  run('git', 'worktree', 'add', '--detach', worktree, dev);
  try {
    const exec = (cmd: string, ...args: string[]) => command(worktree, cmd, args);
    writeFileSync(join(worktree, 'RELEASE.md'), manifest);
    exec('git', 'add', 'RELEASE.md');
    exec('git', 'commit', '-m', `Prepare i247 v${version}`);
    exec('git', 'push', 'origin', `HEAD:refs/heads/${branch}`);
    console.log(openReleasePull(branch, version, join(worktree, 'RELEASE.md')));
  } finally {
    run('git', 'worktree', 'remove', '--force', worktree);
  }
}

function openReleasePull(branch: string, version: string, notes: string) {
  const title = `Release i247 v${version}`;
  if (appLogin()) return github('api', `repos/${repository}/pulls`, '--method', 'POST',
    '-f', 'base=main', '-f', `head=${branch}`, '-f', `title=${title}`, '-f', `body=${readFileSync(notes, 'utf8')}`, '--jq', '.html_url');
  return github('pr', 'create', '--repo', repository, '--base', 'main', '--head', branch,
    '--title', title, '--body-file', notes);
}
