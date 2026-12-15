# Изделие 247

[![Line coverage unavailable](https://github.com/maddevsio/i247/blob/coverage-report/coverage.svg?raw=true)](https://github.com/maddevsio/i247/blob/coverage-report/README.md)
[![Check on main](https://github.com/maddevsio/i247/actions/workflows/check.yml/badge.svg?branch=main&event=push)](https://github.com/maddevsio/i247/actions/workflows/check.yml?query=branch%3Amain+event%3Apush)

**Изделие 247** (*Izdeliye 247*, “Product No. 247”) provides portable
configuration, plugins, sensors and CLI tools that work with T3 Code to run a
24/7 agent factory. Together they turn approved GitHub issues into pull requests
with tests, independent review and product acceptance. People set direction
while agents carry the work through a visible, repeatable process.

## Prerequisites

- Node.js 22.13 or newer and npm.
- Git 2.36 or newer and GNU Make 3.81 or newer (`gmake` on macOS if needed).
- GitHub CLI (`gh`) 2.45.0 or newer, authenticated for the target repository.
- T3 Code with access to the target checkout and the configured agent providers
  installed and authenticated.
- Required CI in the target repository. [Manual CI contract](docs/manual-ci.md)

Linux and macOS are supported natively. Use WSL on Windows.

## Quick start

```sh
curl -fsSL https://github.com/maddevsio/i247/releases/latest/download/install-i247.sh | bash
```

The latest URL works once the latest stable release publishes `install-i247.sh`.
To download and inspect the installer before running it:

```sh
curl -fL https://github.com/maddevsio/i247/releases/latest/download/install-i247.sh -o install-i247.sh
less install-i247.sh
bash install-i247.sh
```

For a reproducible install, replace `latest/download` with
`download/<tag>` using a tag that publishes the installer. Each installer
verifies the archive for its own release. It reports the installed version,
full source SHA, and launcher path. No sudo is required.

Add the reported launcher directory to your PATH. With the default installation
path, run `export PATH="$HOME/.local/share/i247/runtime/bin:$PATH"`. Set
`HARNESS_RUNTIME` before installation to select a different user-owned directory.
In the target repository, run `i247 hello` to set up the project.

Run `i247 update --check` to check for releases. See the
[runtime guide](docs/harness-runtime.md#project-update-and-client-packages) for
explicit updates and rollback.

## Install from source

```sh
git clone https://github.com/maddevsio/i247.git
cd i247
make install
i247 --version
```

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

Follow the next action it prints. Use `i247 diagnostics` to check readiness.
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
| Maintain the installation | [Verified runtime](docs/harness-runtime.md) · [Schedules](docs/external-schedules.md) |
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
