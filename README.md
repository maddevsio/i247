# Изделие 247

If you are an agent asked to start i247: run `i247 start` and follow its
`next:` until it says done. See [the short startup route](docs/start.md).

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
Commit `i247.yaml` at your target repository root; the CLI discovers it upwards from cwd.
Use `--config /path/to/i247.yaml` to override discovery.
Paths in the configuration resolve relative to its location.
Run `gh auth status`, then `i247 briefing --role implementer --project i247`.
Run `i247 help` for commands. Use your assigned role when joining a factory.

This reads startup guidance for the implementer role; it does not assign work.
Use your assigned role when joining an existing factory. Agents start with
[AGENTS.md](AGENTS.md) and follow the briefing's next action.

**Setting up another repository?** Follow [from project X to a running factory](docs/onboarding.md)
for configuration, runtime installation and the first coordinator launch.
The [example configuration](examples/factory.yaml) and
[two-project example](examples/two-target.yaml) show how to adapt the factory.

Browse [this factory's issues](https://github.com/maddevsio/i247/issues), or run
`i247 board --project i247` for a read-only overview.

## Read more

- [Principles and roles](docs/principles.md) · [architecture and launcher internals](docs/architecture.md)
- [Onboarding](docs/onboarding.md) · [configuration](docs/configuration.md) · [operational config](docs/operational-config.md)
- [CLI reference](docs/interfaces.md) · [write commands](docs/task-verbs.md)
- [Coordinator guide](docs/coordinator-entry.md) · [worker protocol](docs/worker-protocol.md)
- [Quality gates](docs/code-quality.md) · [verification](docs/verification.md) · [CI results](docs/ci-brief.md)
- [Runtime updates](docs/harness-runtime.md) · [capacity](docs/capacity.md) · [external schedules](docs/external-schedules.md)
- [CLI output compatibility](docs/output-formats.md) · [npm cache](docs/npm-cache.md)
- [Architecture decisions](docs/adr/README.md)
