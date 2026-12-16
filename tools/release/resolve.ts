import { appendFileSync, readFileSync } from 'node:fs';
import { run } from '../../scripts/build/launcher-state.mjs';
import { pages } from './github.ts';
import { repository } from '../../src/release/version.ts';
import { isReleaseBranch, releaseVersion } from './version.ts';

type ReleasePr = { number: number; merged_at: string | null; merge_commit_sha: string; base: { ref: string }; head: { ref: string; repo: { full_name: string } | null } };

type Check = { path: string; event: string; conclusion: string; head_branch: string; head_repository: { full_name: string } | null; head_sha: string };

const { GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath } = process.env;
if (!eventPath || !outputPath) throw new Error('GitHub Actions event and output paths are required');
const { workflow_run: check } = JSON.parse(readFileSync(eventPath, 'utf8')) as { workflow_run: Check };
if (check.path.split('@')[0] === '.github/workflows/check.yml' && check.event === 'push'
  && check.conclusion === 'success' && check.head_branch === 'main' && check.head_repository?.full_name === repository) {
  const sha = check.head_sha;
  if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Error('Expected the checked main commit SHA');
  const prs = pages<ReleasePr>(`commits/${sha}/pulls?per_page=100`).filter(pr => pr.merged_at && pr.merge_commit_sha === sha
    && pr.base.ref === 'main' && pr.head.repo?.full_name === repository && isReleaseBranch(pr.head.ref));
  if (prs.length) {
    if (prs.length !== 1) throw new Error(`Ambiguous release PR for ${sha}`);
    const git = (...args: string[]) => run(process.cwd(), 'git', args).trim();
    if (!git('diff', '--name-only', `${sha}^1`, sha, '--', 'RELEASE.md')) {
      throw new Error(`Release PR #${prs[0].number} must change RELEASE.md`);
    }
    const version = (JSON.parse(git('show', `${sha}:package.json`)) as { version: unknown }).version;
    if (typeof version !== 'string' || !version) throw new Error('Missing approved package version');
    releaseVersion(version, []);
    const notes = git('show', `${sha}:RELEASE.md`);
    if (!notes || notes.includes('replace this placeholder')) {
      throw new Error('Release notes must be present and free of the migration placeholder');
    }
    appendFileSync(outputPath, `sha=${sha}\nversion=${version}\n`);
  }
}
