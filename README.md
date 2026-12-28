# Изделие 247

[![Downloads](https://img.shields.io/github/downloads/maddevsio/i247/total?label=Downloads&color=0074a6)](https://github.com/maddevsio/i247/releases)
[![Coverage](https://github.com/maddevsio/i247/blob/coverage-report/coverage.svg?raw=true)](https://github.com/maddevsio/i247/blob/coverage-report/README.md)
[![Check on main](https://github.com/maddevsio/i247/actions/workflows/check.yml/badge.svg?branch=main&event=push)](https://github.com/maddevsio/i247/actions/workflows/check.yml?query=branch%3Amain+event%3Apush)

Keep working in your usual environment. i247 adds two chats where the supervisor and coordinator can reach you first.

[Install i247](#quick-start), open your project in a supported agent development environment, and paste this into a new chat.

```text
https://github.com/maddevsio/i247
Set up an agent factory for this repo. Codex writes the code. Opus reviews it.
```

**Изделие 247** (*Izdeliye 247*, “Product No. 247”) provides portable project configuration, dynamic rules, sensors, plugins and CLI tools for running a 24/7 agent factory. People set direction, and agents follow a shared workflow that turns approved GitHub issues into tested pull requests with independent review and product acceptance.

Supported agent development environments (ADEs) run and coordinate the agents.

![A new chat in T3 Code and in Orca with the i247 repository link pasted in and the request "Set up an agent factory for this repo. Codex writes the code. Opus reviews it."](docs/assets/readme/setup-in-t3-code-and-orca.png)

<sub>One setup request in two supported environments, T3 Code and Orca. The example project, `shop-api`, is fictional.</sub>

## Prerequisites

- Node.js 22.13 or newer and npm. See the [tested runtime range](docs/runtime.md).
- Git 2.36 or newer and GNU Make 3.81 or newer (`gmake` on macOS if needed).
- GitHub CLI (`gh`) 2.45.0 or newer, authenticated for the target repository.
- Required CI in the target repository. [Manual CI contract](docs/manual-ci.md)

For T3 workflows, install T3 Code and its CLI, grant access to the target checkout,
and install and authenticate the configured agent providers.

For Orca native-chat guidance, keep the local Orca Desktop runtime running.
The startup Chat + Reuse and profile repair blocks expect compatibility with
Orca Desktop 1.4.312 and newer, subject to runtime checks. They warn on stderr
for a known older version and continue. Missing or unrecognized versions also
proceed to the runtime checks.
On Linux, register the Orca IDE CLI as `orca-ide` or set `ORCA_CLI_COMMAND` to
its executable path. On macOS, i247 also looks for `orca` on PATH and in
`/Applications/Orca.app/Contents/Resources/bin/orca`.
For the shell examples, set `ORCA_CLI` to the command you can run directly
(`orca-ide` on Linux, `orca` on macOS when on PATH, or the absolute executable
path, including a custom `ORCA_CLI_COMMAND` path if configured).

Run `i247 briefing --role <role>` from the native chat
and use `i247 startup` to inspect launch readiness. Managed placement, messaging
and schedules use the existing T3 workflows.

Linux and macOS are supported natively. Use WSL on Windows.

## Quick start

```sh
curl -fsSL https://github.com/maddevsio/i247/releases/latest/download/install-i247.sh | bash
```

### Install a specific version

```sh
curl -fsSL https://github.com/maddevsio/i247/releases/download/v0.1.3/install-i247.sh | bash
```

Add the reported launcher directory to your PATH, then run `i247 hello` in your project.
[Runtime locations, verification, and updates](docs/runtime.md#project-update-and-client-packages)

## Install from source

```sh
git clone https://github.com/maddevsio/i247.git
cd i247
make install
i247 version
```

`i247 version` reports the package version, build origin and full source SHA
without contacting GitHub or setting up a build. Use `i247 version --format json`
for the fields `version`, `origin` and `sha`. The origin is `release` for publication
packages, `source` for checkouts and source-built packages, or `unknown` for
packages without recognized provenance. The compatibility flag `i247 --version`
continues to emit just the full SHA and a newline.

By default, `make install` uses the first writable directory on `PATH`.
To select a directory explicitly, run `make install BINDIR="$HOME/.local/bin"`
and add it to the current shell with `export PATH="$HOME/.local/bin:$PATH"`.
The installed `i247` launcher is a symlink into the source checkout, so keep
that checkout at its installed path.

## Set up a project

Leave the i247 source checkout and change to the root of the target Git
repository you want i247 to manage. Run:

```sh
i247 hello
```

Follow the next action it prints. Use `i247 setup` to prepare and validate a
project. Use `i247 startup` to inspect configured roles, schedules and holds.
Pass `--config PATH` to select a specific installation. Both commands report
guidance without applying changes or launching roles.
The onboarding guide takes one approved issue through assignment,
independent review, exact-candidate CI and verified delivery.
[Quick start](docs/start.md) · [Operator onboarding](docs/onboarding.md)

Joining an existing installation? Run `i247 briefing --role ROLE` with your
assigned role and follow its next action. [Coordinator guide](docs/coordinator-entry.md) ·
[Worker protocol](docs/worker-protocol.md)

## Documentation

| Find | Read |
| --- | --- |
| Roles, task lifecycle and evidence | [Architecture](docs/architecture.md) · [Principles](docs/principles.md) |
| Set up or adapt a project | [Configuration](docs/configuration.md) · [Examples](examples/config/README.md) · [Installation state](docs/operational-config.md) |
| Commands and input formats | [CLI reference](docs/interfaces.md) · [Task commands](docs/task-verbs.md) |
| Maintain the installation | [Verified runtime](docs/runtime.md) · [Schedules](docs/external-schedules.md) |
| Check a candidate | [Verification](docs/verification.md) · [CI reports](docs/ci-brief.md) |

Use `i247 <verb> --help` or `--schema` for command inputs and
`i247 config reference` for supported settings.

## Contribute

Use [GitHub Issues](https://github.com/maddevsio/i247/issues) to report a
problem or propose a change. Include the expected result, what happened, and
relevant command output with credentials removed.

To submit a change, follow the [repository quality guide](docs/code-quality.md),
run `make setup` and `make quick`, and open a PR from your branch. Link the issue
if there is one and list the checks you ran and their results. Maintainers
coordinate independent review, full CI and product acceptance where required.

Agents assigned through i247 follow the [agent instructions](AGENTS.md).

## License

i247 is released under the [MIT License](LICENSE).
