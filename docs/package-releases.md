# Publish an i247 package

Run `make release` from the i247 checkout with an authenticated GitHub CLI.
It prepares a branch from `origin/dev`, adds the package version and release
notes, and opens a PR into `main`. The command uses a temporary worktree.
The local branch and working files stay intact.

Release preparation renders `RELEASE.md` from
[`.github/release-notes.md`](../.github/release-notes.md). The notes list merged
`dev` PRs in the integration range and credit their authors and the authors
of explicitly linked issues. Use GitHub's closing-issue links or a closing
reference such as `Closes #123` in the PR description. To supply migration
instructions, add a `## Migration` section to the PR description. The release
notes omit the section when no included PR supplies instructions.

Run `I247_RELEASE_NOTES_PREVIEW=1 make release` to print the generated notes
without creating a branch, PR or release. In preparation, both SHA links point
to the integration commit. The publisher writes the checked package commit as the full SHA on the first
line for existing installers and retains the Integration SHA link. GitHub builds its Contributors section from the @mentions.

The suggested stable SemVer starts from the greater of the package version
on `dev` and the highest remote stable `vX.Y.Z` tag. For `0.x` it increments
the patch. From `1.0.0` it increments the minor and resets the patch to zero.
Use `make release VERSION=0.2.0` to set the proposal explicitly. The version
uses three decimal components without leading zeros, a `v` prefix, or a suffix.
The release tag adds the `v` prefix.

Before approving the release PR:

1. Review the prepared changelog from the most recently published stable release
   through the selected `dev` commit. The first release uses `main` as its base.
   Use a merge commit for release PRs so Git preserves the promoted history.
2. If the proposed version needs adjustment, run
   `npm version 0.1.4 --no-git-tag-version --ignore-scripts` on the release PR
   branch and commit the resulting `package.json` and `package-lock.json`.
   Update the PR title to match. The publisher reads the version from the
   checked commit's `package.json`.
3. Merge the reviewed PR into `main`. Wait for **Check** on the exact merge
   SHA and then **Publish i247 release**. If the Check run was canceled, rerun
   Check on that original run. If publication was interrupted, rerun the
   publication workflow.

The publisher recognizes a merged internal `release/*` PR with a change to
`RELEASE.md`. It reads the checked SHA from the successful Check run and
uses that commit throughout packaging and publication. A later push to
`main` does not change the selected SHA.

Run `make package-check` to validate the publish selection from a clean checkout
before installing dependencies or compiling. To validate an existing tarball,
run `make package-check ARCHIVE=/path/to/i247.tgz` from the matching revision
with the matching clean `dist/` (including its release stamp) and lockfile-resolved
production dependencies installed. Release CI stages a clean compilation and
production install and checks the tarball against both before uploading.
The runtime build compiles `src/`. Repository tooling under `tools/` stays
out of the build and archive. The archived README links to excluded repository
files at the packaged source SHA.

The release at tag `vX.Y.Z` publishes four assets:

| Asset | Contents |
| --- | --- |
| `i247.tgz` | Runtime package with `package-lock.json`, the approved version in `package.json` and the source SHA in `dist/release.json` |
| `i247.tgz.sha256` | SHA-256 and filename in `sha256sum --check` format |
| `release.json` | JSON object with `version`, `sha`, `artifact`, `sha256` and `installer` (protocol and SHA-256) |
| `install-i247.sh` | Executable installer pinned to the published version, source SHA and archive digest |

Lookup by version uses the exact version tag. Lookup by SHA enumerates
published releases and matches the full SHA on the first line of the release
body (`Source SHA: <sha>`). Both lookups can verify `release.json` against
the tag target and use the installer digest to verify the target installer. The
installer verifies the package and installs its locked production dependencies
in the staging directory. The archive contains no `node_modules`.
Published release retries return the existing release for the same version
and SHA. A reserved version at a different SHA fails with the conflicting
SHA. The workflow preserves the existing tag and release in that case.

Publishing makes the package available for consumers' explicit updates.
Their active installations are unchanged.

### Exact CI before merging

Select a separate smoke-verified source runtime that contains the release CI
entrypoint. If needed, provision one with `make install-from-source` using the
existing factory configuration, a separate `RUNTIME` directory and a trusted
source revision containing the entrypoint. This gate requires the verified source
checkout. The writer selector accepts the tracked entrypoint at
`tools/release/ci-main.ts` or the retained `src/release/ci-main.ts` layout.
`i247 update --ref` activates a client package.

```sh
make release RELEASE_PR=123 RUNTIME=/path/to/source-runtime DRY_RUN=1
make release RELEASE_PR=123 RUNTIME=/path/to/source-runtime DRY_RUN=0 \
  HEAD_SHA=<head-from-preview> BASE_SHA=<base-from-preview> MERGE_SHA=<merge-from-preview>
```

The preview reads the open internal release PR, the live `main` base and
GitHub's generated merge. It prints those identities, the selected writer
revision and the workflow arguments. Dispatch rechecks the same facts in the
verified writer and refuses if any of the three SHAs change. The request runs
**Check** from `main` against the exact merge result. Inspect the Actions run
for that PR, head, base and merge before approving. If the dispatch result is
uncertain, inspect Actions before retrying.
