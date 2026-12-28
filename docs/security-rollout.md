# Repository security rollout

Dependabot checks npm at the repository root and workflows in `.github/workflows` weekly. Version PRs target `dev`, with up to three open PRs per ecosystem. Minor and patch updates form one group per ecosystem. Major updates get individual PRs. The configuration takes effect from the default branch. Security updates are a separate GitHub setting and target `main`. Enable automatic security PRs only with owner authorization after #1222 is operational. The supervisor routes fixes through the coordinator into `dev`. Every release requires owner approval.

## Maintainer verification

Read-only repository observations on 2026-12-28. The maintainer handles live settings and sensitive findings under separate authorization. Preserve the Check gate and the existing required checks during rollout.

| Control | Observation | Follow-up owner |
| --- | --- | --- |
| Dependency graph | GitHub returned an SBOM. | Maintainer verifies expected manifests and version-update PRs after the file arrives on `main`. |
| Dependabot alerts | Enabled. The open-alert query returned no findings. Automatic security updates are disabled. | Maintainer verifies security update eligibility after #1222 and owner authorization. |
| Private vulnerability reporting | Enabled. Signed-out users are redirected to GitHub sign-in. | Maintainer verifies the form as a signed-in non-admin without submitting a report and confirms the intended notification recipients. |
| Secret scanning and push protection | Both enabled. The open-alert query returned no findings. | Maintainer monitors results privately. |
| CodeQL default setup | Configured. The open-alert query returned findings. | Maintainer triages privately. |
| GitHub Code Quality | Configured for JavaScript and TypeScript. Coverage display is pending a qualifying default-branch upload. | Supervisor verifies the dashboard against the published source report and checks the first eligible comparison after owner-approved release. |

## Coverage publication

Check retains Cobertura XML and the Vitest line summary from the same full test invocation as an artifact named by run and attempt. A successful default-branch push takes the current attempt or the attempt named by delivered-tree verification. The upload requires an exact Git tree, tracked source filenames and matching line totals. Older, expired or selective runs can lack the artifact. Batch prefix checks can cover an earlier tree for delivery while the full batch report remains ineligible for that earlier tree.

A [representative dispatch run](https://github.com/maddevsio/i247/actions/runs/52347357489) has no associated PR in the Actions API. Its run ref and SHA are the workflow's `dev` ref and commit; the independently checked-out merge is a different SHA. The pinned coverage action uses the run ref and SHA for dispatch and has no explicit PR input. Check reports these runs as skipped. The default-branch coverage baseline must exist before any eligible comparison can be verified.

### Temporary actionlint compatibility

The protected Check on both `dev` and `main` pins actionlint 1.7.12. Its permission list predates GitHub's `code-quality` scope. The owner approved one anchored exception for that diagnostic in Check. The mandatory workflow test enforces the exact exception and permits one `code-quality: write` grant on the default-branch upload job. The pinned linter invocation and all other diagnostics remain in force.

Remove the exception once both protected dispatch bases pin versions that recognize `code-quality`. Track [upstream actionlint support](https://github.com/rhysd/actionlint/pull/674). After an owner-approved release, verify the dashboard against the source report and check the first eligible PR comparison.
