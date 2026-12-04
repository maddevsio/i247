# Изделие 247

[![Line coverage unavailable](https://github.com/maddevsio/i247/blob/coverage-report/coverage.svg?raw=true)](https://github.com/maddevsio/i247/blob/coverage-report/README.md)
[![Check on main](https://github.com/maddevsio/i247/actions/workflows/check.yml/badge.svg?branch=main&event=push)](https://github.com/maddevsio/i247/actions/workflows/check.yml?query=branch%3Amain+event%3Apush)

If you are an agent asked to start i247: run `i247 hello` and follow its
`next:` to set up the target. Run `i247 diagnostics` to inspect readiness. See [the short startup route](docs/start.md).

**Изделие 247** (*Izdeliye 247*, “Product No. 247”) is an agent factory that works 24/7.
It turns approved GitHub issues into pull requests with tests, independent review
and product acceptance. The aim is to let people set direction while agents carry
work through a visible, repeatable process.

## How it works

```text
Owner (human): intent and approved scope
  → Supervisor: product decisions and priorities
    → Coordinator: assignments and progress
      → Specialists: implementation → independent review → acceptance

GitHub issues: requirements, assignments, decisions → PRs: changes and CI evidence
T3 Code: agent conversations, execution and schedules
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
i247 init --defaults
i247 config check
i247 briefing --role supervisor
```

`init` detects the repository, publishing login and workflow job names. Review the
root `i247.yaml`, provider profiles and CI identity contract before starting the
factory with `i247 hello`. The target's own README is its initial context; no i247
internal docs need to be copied into it. Configuration paths resolve relative to
the config file, discovered upwards from the project root or a subdirectory.
Without a root `i247.yaml`, project commands refuse and point to `i247 init`. Use `--config /path/to/i247.yaml`
to select another installation. The selected file supplies the project identity.
`config check` validates locally. Add `--native` to check the native Priority catalog online.
See the [two complete configuration examples](examples/config/README.md) for batch delivery and project delivery with scheduled reporting.

Joining an existing factory: use your assigned role and follow briefing's `next:`.
Briefing supplies guidance and grants no assignment. Static sections such as
`--section next` are local; `--format json` and `--section all` retain full context
and explicit live observations. Use `i247 help` for commands.

Follow [from project X to a running factory](docs/onboarding.md) to review the
configuration, install a verified runtime and launch the first coordinator.
The [bootstrap template](i247.bootstrap.yaml) explains optional fields.

Browse [this factory's issues](https://github.com/maddevsio/i247/issues), or run
`i247 board` for a read-only overview.

## Read more

- [Principles and roles](docs/principles.md) · [architecture and launcher internals](docs/architecture.md)
- [Onboarding](docs/onboarding.md) · [configuration](docs/configuration.md) · [operational config](docs/operational-config.md)
- [CLI reference](docs/interfaces.md) · [write commands](docs/task-verbs.md)
- [Coordinator guide](docs/coordinator-entry.md) · [worker protocol](docs/worker-protocol.md)
- [Quality gates](docs/code-quality.md) · [verification](docs/verification.md) · [CI results](docs/ci-brief.md)
- [Runtime updates](docs/harness-runtime.md) · [capacity](docs/capacity.md) · [external schedules](docs/external-schedules.md)
- [CLI output compatibility](docs/output-formats.md) · [npm cache](docs/npm-cache.md)
- [Architecture decisions](docs/adr/README.md)
