# i247

Run `i247 hello` and follow its setup guidance. Run `i247 diagnostics` to
check readiness. When diagnostics reports `workflow-ready`, the owner runs
`i247 start`. See [the short startup route](docs/start.md).

**i247** is an agent factory that works 24/7.
It turns approved GitHub issues into pull requests with tests, independent review
and product acceptance. The aim is to let people set direction while agents carry
work through a visible, repeatable process.

## How it works

```text
Owner (human): intent and approved scope
  → Supervisor: product decisions and priorities
    → Coordinator: assignments and progress
      → Specialists: implementation → independent review → acceptance

GitHub: issue requirements, PRs and CI evidence
i247: permissions, assignments, STOP and decision receipts in SQLite
T3: workflow execution, checkpoints, role conversations and waits
```

The CLI enforces ownership and work transitions, and publishes evidence for the
exact revision being delivered. GitHub is the work board; T3 runs the agents.
See the [principles](docs/principles.md) for the design and role boundaries.

## Prerequisites

- Node.js 22.13 or newer and npm.
- Git 2.36 or newer and GNU Make 3.81 or newer (`gmake` on macOS if needed).
- GitHub CLI (`gh`) 2.45.0 or newer, authenticated for the target repositories.
- Claude Code and Codex CLIs installed and authenticated, with sufficient capacity.
- T3 Code configured with your target projects and agent profiles.
- Required CI configured in each target repository; see [manual CI](docs/manual-ci.md).

Linux and macOS are supported natively; use WSL on Windows.

## Install

Clone this repository, then run `make install` (Node.js and npm are required).
It installs a launcher into the first writable directory on PATH; keep the checkout.
Use `make install BINDIR=/your/bin` to choose another directory on PATH.
Run `i247 --version` from any directory to print the installed Git revision.
From your target repository root, generate one project configuration:

```sh
cd /path/to/your/project
gh auth status
i247 hello
i247 init --defaults --t3-project YOUR_T3_PROJECT --t3-environment YOUR_T3_ENVIRONMENT_ID
i247 config check
i247 diagnostics
```

`init` detects the repository, publishing login and workflow job names. Review the
root `i247.yaml`, provider profiles and CI identity contract. Enable Workflows
in T3 Labs and use a verified i247 runtime for authorized GitHub operations.
For the tracked self-hosting configuration, supply `I247_T3_PROJECT` and
`I247_T3_ENVIRONMENT_ID` to both i247 and the T3 workflow host.
[.env.example](.env.example) lists the telemetry and notification inputs.
The target's README supplies initial context. Configuration paths resolve
relative to the config file, discovered upwards from the project root or a
subdirectory.
Without a root `i247.yaml`, project commands refuse and point to `i247 init`. Use `--config /path/to/i247.yaml`
to select another installation. The selected file supplies the project identity.
`config check` validates locally. Add `--native` to check the native Priority catalog online.
The owner starts a ready installation with `i247 start` and can activate STOP
with `i247 stop`.

Joining an existing factory: use your assigned role and follow briefing's `next:`.
Briefing supplies guidance and grants no assignment. Static sections such as
`--section next` are local; `--format json` and `--section all` retain full context
and explicit live observations. Use `i247 help` for commands.

Follow [from project X to a running factory](docs/onboarding.md) to review the
configuration, prepare the GitHub contract and install a verified runtime.
The [bootstrap template](i247.bootstrap.yaml) explains optional fields.

Browse [this factory's issues](https://github.com/maddevsio/i247/issues), or run
`i247 board` for a read-only overview.

## Contributing

See the [contribution guide](CONTRIBUTING.md) for support questions, bug reports,
proposals, security reporting and pull requests.

## Admit an issue to this factory

An authorized maintainer reviews public intake in GitHub and records approved
scope in trusted installation configuration under `githubReadiness.intakeApprovals`.
Each entry is keyed by issue number and contains the GitHub author's `authorId`
(the issue REST response's `user.node_id`) and `requirements` (the canonical
SHA-256). Find both values under `intake` in `task-status --format json`.
Review the current scope again before replacing the hash after a requirements edit.
The workflow's bounded queue observation lists unapproved issues from its
current page under `triage` for maintainer review in GitHub.

The owner asks the supervisor to admit the approved issue.
For an existing task, the supervisor uses `i247 task-edit --state auto` with
the issue and their bound session. The factory applies `i247:ready` when
dependencies are closed and `i247:waiting` while they are open. Use
`i247:backlog` through the backlog transition for parked work.

At cutover, the coordinator runs `i247 config labels` with their bound session
against the updated installation to create its configured labels. Keep existing
`ready`, `waiting` and `backlog` labels for the human queue. Admit existing
issues individually as the owner approves them. The bounded readiness query
filters on `i247:ready` and checks each result against the configured approval.

This installation sets `ci.precedence: never` so priority dispatch leaves
competing runs queued. Delivery still requires the configured exact-SHA CI gate.

## Read more

- [Principles and roles](docs/principles.md) · [architecture and launcher internals](docs/architecture.md)
- [Onboarding](docs/onboarding.md) · [configuration](docs/configuration.md) · [operational config](docs/operational-config.md)
- [CLI reference](docs/interfaces.md) · [write commands](docs/task-verbs.md)
- [Coordinator guide](docs/coordinator-entry.md) · [worker protocol](docs/worker-protocol.md)
- [Quality gates](docs/code-quality.md) · [verification](docs/verification.md) · [CI results](docs/ci-brief.md)
- [Install and update i247](docs/install-and-update.md) · [capacity](docs/capacity.md) · [external schedules](docs/external-schedules.md)
- [CLI output compatibility](docs/output-formats.md) · [npm cache](docs/npm-cache.md)
- [Architecture decisions](docs/adr/README.md)

## License

i247 is released under the [MIT License](LICENSE). Bundled runtime dependencies
carry their own license files.

## Acknowledgements

Thanks to [@puzanov](https://github.com/puzanov) and
[@blitz-1306](https://github.com/blitz-1306) for their contributions to i247.
