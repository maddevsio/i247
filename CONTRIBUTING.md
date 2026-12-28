# Contributing to i247

## Choose a reporting route

- **Bug report.** Choose **Bug report** in the [issue chooser](https://github.com/maddevsio/i247/issues/new/choose).
  Include the version, environment, steps to reproduce, expected and actual
  results, and relevant logs. Remove credentials and private information.
- **Feature request.** Choose **Feature request** in the same chooser. Explain
  the problem and the outcome you want. Once there's agreement, maintainers can
  link a separate implementation task and reference both issues in the PR.
- **Security vulnerability.** Follow [SECURITY.md](SECURITY.md) to report
  privately. If the chooser link is unavailable, use the link in the security
  policy directly. Keep sensitive details out of public issues, including blank
  issues, and pull requests.
- **Conduct concern.** Report privately to [pavel@maddevs.io](mailto:pavel@maddevs.io).
  See the [Code of Conduct](CODE_OF_CONDUCT.md) for how reports are handled.

## Open a pull request from a fork

1. Use Node.js 22.13 or newer with npm, Git 2.36 or newer, GNU Make 3.81 or
   newer, and GitHub CLI (`gh`) 2.45.0 or newer. Sign in with `gh auth login`
   using your own GitHub account. External contributors need no i247 project
   credentials or agent assignment.
2. Fork the repository on GitHub. Clone your fork, then create a feature
   branch from the upstream `dev` branch.

   ```sh
   git clone https://github.com/YOUR-USERNAME/i247.git
   cd i247
   git remote add upstream https://github.com/maddevsio/i247.git
   git fetch upstream dev
   git switch -c my-change upstream/dev
   make setup
   ```

3. Make your change, run the tests relevant to it, and run `make quick`.
   See the [repository quality guide](docs/code-quality.md) for test and
   quality requirements.
4. Push your branch to your fork and open a PR targeting
   `maddevsio/i247:dev`. Describe what changed and why, list the checks you ran
   and their results, and link the original issue when there is one.

Maintainers coordinate full CI on the exact candidate revision, independent
review, and any required product acceptance. Agents assigned through i247
follow the [agent instructions](AGENTS.md).
