# Publish an i247 package

Run `make release` from the i247 checkout with an authenticated GitHub CLI.
It pins one `origin/dev` commit, adds release notes to that commit on a
release branch, and opens a PR into `main`. The command uses a temporary worktree.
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

Before preparing the release, select a stable SemVer above the highest remote
stable tag. On a branch from current `dev`, run
`npm version 0.1.3 --no-git-tag-version --ignore-scripts` with your selected
version. Check the diff for the manifest version and both lockfile version
fields, including `packages[""].version`. Preserve dependency declarations and
the resolved dependency inventory. Merge those version changes through the
normal dev PR gate.

`make release` uses the version committed on the pinned dev SHA. For example,
when dev has approved `0.1.3`, it targets `release/0.1.3-<dev-sha-prefix>` and
opens `Release i247 v0.1.3`. Use `make release VERSION=0.1.3` to assert the
expected version. A mismatch, invalid version or version at or below an
existing stable tag blocks preparation. The notes preview works before the
version PR lands.

Before approving the release PR:

1. Review the prepared changelog from the most recently published stable release
   through the selected `dev` commit. The first release uses `main` as its base.
   Use a merge commit for release PRs so Git preserves the promoted history.
2. Merge the reviewed PR into `main`. Wait for **Check** on the exact merge
   SHA and then **Publish i247 release**. If Check needs a retry, select **Re-run all jobs** on that
   original post-merge run and verify success on the exact merge SHA. If publication was interrupted, rerun the
   publication workflow.

The publisher recognizes a merged internal `release/*` PR with a change to
`RELEASE.md`. It reads the checked SHA from the successful Check run and
uses that commit throughout packaging and publication. A later push to
`main` does not change the selected SHA.

## Verify release provenance before use

Use a [GitHub CLI with attestation support](https://cli.github.com/manual/gh_attestation_verify)
that accepts all flags below. In Bash, set the desired tag and resolve its
commit directly from GitHub. The publisher creates lightweight tags at the
checked commit. The manifest is not needed to choose the expected source.

```bash
(
  set -euo pipefail
  tag=vX.Y.Z
  repo=maddevsio/i247
  TAG_COMMIT_SHA=$(git ls-remote --exit-code "https://github.com/$repo.git" "refs/tags/$tag" | cut -f1)
  [[ "$TAG_COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]]
  assets=$(mktemp -d)
  gh release download "$tag" --repo "$repo" --dir "$assets" \
    --pattern i247.tgz --pattern i247.tgz.sha256 --pattern release.json --pattern install-i247.sh
  for name in i247.tgz i247.tgz.sha256 release.json install-i247.sh; do
    FILE="$assets/$name"
    gh attestation verify "$FILE" --repo maddevsio/i247 \
      --signer-workflow maddevsio/i247/.github/workflows/release.yml \
      --source-digest "$TAG_COMMIT_SHA" --deny-self-hosted-runners
  done
  printf 'Verified all four assets in %s\n' "$assets"
)
```

A failed command means verification is incomplete. Missing evidence, an
unsupported CLI, a different workflow or source commit, and changed bytes
all prevent a successful verification. Provenance verification is optional
and the existing checksum and installation procedures still apply.

### Check and recover attestation

Publication and attestation have separate jobs. The attestation job downloads
the four published files, compares them with the validated package from the
same run, and requires the workflow source, successful Check SHA and release
tag to match before signing. A later main push can cause a source mismatch
even when publication succeeded. An existing published version is skipped
by the signer.

If the attestation job fails after publication, inspect its summary and
verify that the original inputs are still available and unchanged. For a
transient failure, select **Re-run failed jobs** on the same successful
publication run so the retry reuses its source revision, release identity
and package digests. If the original identities or bytes cannot be verified,
record the provenance gap. Never republish, move the tag or sign a different
revision to recover.

After the next separately owner-approved release, run the verification
commands on four fresh downloads. Record the tag, independently resolved
commit, workflow run and per-file verification result. Controlled tests
exercise the gate before rollout. Live verification is complete only after
all four files from that release pass.

## Verify a downloaded archive

Keep the downloaded release assets outside a fresh source checkout. Verify the
release manifest against the trusted release identity and check the archive
digest against the manifest. Use the full source SHA from the verified manifest
and Node.js 22 to run these commands from the checkout.

```sh
assets=/absolute/path/to/release-assets
source_sha=$(node -p 'require(process.argv[1]).sha' "$assets/release.json")
git checkout --detach "$source_sha"
make package-check
make dependencies
node scripts/build/build.mjs --package
make package-check ARCHIVE="$assets/i247.tgz"
```

The first `make package-check` checks the source publish rules and file selection
before dependencies or `dist/` exist. `make dependencies` installs the locked
checkout dependencies needed to compile. The package build creates
`dist/release.json` alongside the compiled output. The final check uses those
locally built files to determine the expected archive inventory, rejects
unexpected or missing members and checks the packaged README links. Leave the
downloaded archive outside the checkout throughout verification.

On Linux with Node.js 22, the published v0.1.3 archive passed the sequence
above at its manifest source SHA `860e2d167320cefe3abfac63a296b603d917e7c4`.
In the same checkout, `make build` exited 0, but running
`make package-check ARCHIVE="$assets/i247.tgz"` immediately after the ordinary
build exited 2 with `Error: Expected regular package file: dist/release.json`.
The ordinary build leaves that release stamp to the package build.

Release CI installs build dependencies in the source checkout, compiles
`src/` into a clean packaging directory, writes the release stamp and checks
the archive before upload. Repository tooling under `tools/` stays outside
the build and archive. The archived README links to excluded repository files
at the packaged source SHA. The archive ships `package-lock.json` and the
policy rejects bundled `node_modules`. The target installer runs
`npm ci --omit=dev --ignore-scripts` in the staged candidate before activation.
Launcher smoke testing primes the npm cache for the pinned production
dependencies, then installs the tarball offline with
`npm install --offline --ignore-scripts --omit=dev` into a temporary consumer
prefix. See [#1088](https://github.com/maddevsio/i247/issues/1088) for the
package checks and [#1094](https://github.com/maddevsio/i247/issues/1094) for
the thin archive and installer.

## Published assets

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
the tag target and use the installer digest to verify the target installer.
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

If the candidate Check needs a retry, select **Re-run all jobs** on the
original candidate run. Check names its entry and conformance report artifacts
`ci-entry-<run-id>-<attempt>` and `ci-conformance-<run-id>-<attempt>`. With
**Re-run failed jobs**, successful producer jobs keep their earlier artifact
names, so retried jobs can fail to restore reports under the new attempt's names.
Release #1183 showed this in the
[failed retry](https://github.com/maddevsio/i247/actions/runs/50912600163/attempts/2)
and the [successful full rerun](https://github.com/maddevsio/i247/actions/runs/50912600163/attempts/3)
of the same run. Before approving, verify that the successful Check matches the
exact PR, head, base and merge.
