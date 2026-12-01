# Contributing to i247

**Publication blocker.** The repository and its GitHub issue tracker are private,
and i247 has no verified public channel for contributions or feedback. Maintainers
must confirm a public route before publishing this guide for outside contributors.

Once the repository and tracker are open to outside contributors, use the
[GitHub issue tracker](https://github.com/maddevsio/i247/issues) for support questions,
bug reports and proposals. Contributors can submit feedback without holding a
factory role.

## Submit feedback

Search open and closed issues first. Add relevant details to an existing issue
when it covers the same request. For a new issue, include the following details.

- **Support question.** Describe what you are trying to do, your i247 version,
  and what you have already tried.
- **Bug report.** Include your i247 version and environment, steps to reproduce
  the bug, and the expected and actual results. Remove credentials and private
  data from logs and examples.
- **Proposal.** Describe the problem, who it affects, and what a successful
  change would accomplish. Include an example if it helps clarify the request.

## Security reports

Keep suspected vulnerabilities out of public issues, comments and pull requests.
Use a maintainer-confirmed private channel for vulnerability details.

**Publication blocker.** This project has yet to verify a private security
reporting channel. Maintainers must verify the channel and document how to use
it before publishing this guide for outside contributors.

## Maintainer triage

Maintainers check for duplicates, ask for missing details and decide whether to
close, defer or approve a request. Filing a request does not authorize automation.
The project owner approves scope before maintainers admit work to the factory.

## Submit a change

Discuss substantial changes in an issue before opening a pull request. Work on
a branch and keep the change focused on the agreed scope. Run `make quick` from
the repository root before opening a pull request against `main`. Link the issue
and describe what changed and which checks you ran.

The hosted `check` workflow runs the full `make check` gate for the exact
candidate. Maintainers arrange independent review before delivery. See the
[quality rules](docs/code-quality.md) for the local and hosted checks.
