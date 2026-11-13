# i247 conformance scenarios

`make check` runs `tests/main.black-box-smoke.test.ts`: one successful invocation per
verb plus one help invocation to verify catalog completeness. It validates output
against `schemas.json`, recorded from the binary's `--schema`, and checks recorded
requests. At most six isolated child processes overlap ordinary throttle waits; the target is
30 seconds or less. `make quick` selects this smoke when related files change.

`make conformance` runs the full success/refusal/retry matrix and validates responses
against both the recorded schemas and the executable's current `--schema` output.
Equivalent schema declarations need not have identical JSON structure. Both Make
entry points build `dist/main.js` first. Tests execute only the compiled CLI and
never load application modules. Automation runs the full matrix as a separate CI
phase on merge-result candidates, pushes to main and before harness install/update. A failed matrix
prevents runtime activation; the last delivered owner fixes a failure on main.
The unit suite still enforces 100% source coverage on every mandatory check.

To test another executable, set `I247_CONFORMANCE_BINARY=/absolute/path/to/i247`.
The executable receives normal CLI arguments, JSON stdin when specified, and a
fresh working directory, HOME, cache and runtime for each scenario. No credentials
or factory role/session environment is inherited. Trusted identities live in the
scenario's startup arguments.

Scenarios are JSON data. A single-key `$fixture` object resolves a shared value
from `fixtures/recorded.json`; this keeps repeated config and wire bodies in one
place. Each scenario names a verb, success/refusal/retry classification,
arguments, optional stdin and files, expected exit/stderr/output, and ordered
GitHub replies. `attempts` repeats the same command against retained fixture state;
uncertain writes may have taken effect before failing. Retrying must observe that
state. These tests do not claim exactly-once external execution.

Config observations declare `expected.operational` with the config fixture,
project and recorded override rows. The runner derives all operational keys and
defaults from the built executable's `config reference --format text`, combines
them with fixture values and explicit override sources, and compares the complete
rows exactly by key, value and source (ignoring row order). Optional operational
fields need no expectation edit when added to a fixture. No `config show` output
is used to generate expected rows.

The fake `gh` executable occupies the existing transport process boundary. It
consumes exactly one recorded reply per call and never forwards an unknown call.
The runner checks the full ordered request list (therefore method, endpoint and
count), GraphQL documents/variables, and JSON request payloads. Object key order,
GraphQL whitespace and receipt timestamps are normalized; prose and identifiers
are checked. Submitted body strings are reused in subsequent recorded readbacks,
so a fresh receipt time does not require a clock override. Every JSON response,
including JSON emitted on a refused command, is validated against that executable's
`<verb> --schema` output. Success scenarios also check semantic result fields.

Optional process fixtures control Git, Make, npm, provider and runtime smoke
boundaries. These never run an actual build, network Git operation or live smoke
CLI. Runtime activation uses disposable pointers and recorded smoke responses;
cleanup uses a disposable owned binding. `$ROOT`, `$FINGERPRINT`, `$CWD`, `$LAST`
and `$NOW` are fixture substitutions for temporary paths, directory identity and
observation time. Normal CLI and transport calls still execute the built binary.

The historical repository slug in recorded fixtures is intentional synthetic
input, isolated from the live repository by the fake transport. Do not update
persisted evidence/digests by global text replacement after a repository rename.
Add new recordings as data with explicit expected requests and meaningful outputs;
never import `src` or add production test hooks to make a scenario pass.

Scenarios are partitioned by verb into eight test files using `groups.json`. The
catalog test verifies this is a complete, nonoverlapping partition. Each group
prints its elapsed wall time and scenario names, so CI exposes the longest file
without a separate reporter. Vitest retains its configured worker cap.

Child Node processes share Node's ordinary compilation cache within a group;
this avoids repeatedly compiling the built CLI's modules. The cache is disposable
and removed after the file. Other executables can ignore that environment setting.
GitHub mutation spacing, clocks, process timeouts and quality gates are unchanged.
