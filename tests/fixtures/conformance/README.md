# i247 conformance scenarios

`make check` runs `tests/main.black-box-smoke.isolated.test.ts`: one invocation per recorded success
scenario plus one help invocation compared with the discovered command catalog.
New verbs own their behavior tests and need not extend unrelated recordings. It validates output
against `verbs/<verb>.json` schema fields, recorded from the binary's `--schema`, and checks recorded
requests. At most six isolated child processes overlap ordinary throttle waits; the target is
30 seconds or less. `make quick` selects this smoke when related files change. Delivery and delivery-queue
retry recordings also replay here, preserving their exact ordered request assertions.

`make conformance` runs the full success/refusal/retry matrix and validates responses
against both the recorded schemas and the executable's current `--schema` output.
Equivalent schema declarations need not have identical JSON structure. Both Make
entry points build `dist/main.js` first. Behavior scenarios execute only the compiled CLI. The smoke catalog comparison
loads source registration metadata to detect missing built commands. Automation runs the full matrix as a separate CI
phase on merge-result candidates, pushes to main and before verified source activation. A failed matrix
prevents runtime activation; the last delivered owner fixes a failure on main.
The unit suite still enforces 100% source coverage on every mandatory check.

CI records dependency hash evidence only after its real `npm ci` succeeds and the
lockfile is verified unchanged. This prevents the launcher's required first
admission from reinstalling dependencies under running test workers. An unknown
stamp still forces a locked install. The installer records the hash under its lock
only after successful npm ci and an unchanged-lock check. A waiter verifies that
receipt; marker timestamps never prove admission. The launcher only reads it.
The dedicated `.state/dependencies-installed.json` receipt is distinct from the
old launcher-owned stamp, which is never accepted as completed-install proof.

## Packaged launcher adapter (#372)

The package CI step tests the npm-created shim directly for help and a config
read in an offline-installed temporary prefix. The full unchanged matrix then
uses a small adapter, following the existing explicit-interpreter boundary:

| Boundary | Before: `i247-built` | After: installed launcher adapter |
| --- | --- | --- |
| Initial interpreter | `$I247_CONFORMANCE_NODE` | `$I247_CONFORMANCE_NODE` |
| Executed entry | Checkout `dist/main.js` | Installed package `bin/i247.mjs`, which imports shipped `dist/main.js` |
| Caller cwd, arguments, stdin | Passed through | Passed through |
| Child process environment | Fixture `PATH`, HOME, cache and runtime | Same fixture environment; no mock removed or bypassed |
| Fake `git`, `npm`, `node` child commands | Consumed by runtime commands | Consumed by the same runtime commands |
| Exit codes, stdout/stderr, JSON/schema and ordered requests | Existing matrix assertions | Identical assertions and recorded scenarios |
| npm shim coverage | Outside the compiled-entry adapter | Separate real installed-shim help/read smoke before the matrix |

The verified source installation scenarios intentionally install a fake `node` on
`PATH` for runtime smoke child commands. Invoking the npm env-node shim as the
matrix's initial executable would hit that fake before i247 starts. The adapter
selects the matrix's real Node only for the initial launcher process, exactly as
`i247-built` already does. It leaves fixture `PATH` intact for application child
commands. No scenario, recorded expectation, schema or assertion is changed.

To test another executable, set `I247_CONFORMANCE_BINARY=/absolute/path/to/i247`.
The executable receives normal CLI arguments, JSON stdin when specified, and a
fresh working directory, HOME, cache and runtime for each scenario. No credentials
or factory role/session environment is inherited. Trusted identities live in the
scenario's startup arguments.

Scenarios are JSON data. A single-key `$fixture` object resolves a shared value
from `fixtures/<first-hex>/<item>.json`; this keeps repeated config and wire bodies in one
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
Direct `gh api` probes that consume raw JSON declare `headers: false` on their
transport step; other API recordings retain the wrapper’s `--include` default.
Add new recordings as data with explicit expected requests and meaningful outputs;
never import `src` or add production test hooks to make a scenario pass.

Scenarios are partitioned by verb into eight test files using each `verbs/<verb>.json` group field. The
catalog test verifies this is a complete, nonoverlapping partition. Each group
prints its elapsed wall time and scenario names, so CI exposes the longest file
without a separate reporter. Vitest retains its configured worker cap.

Child Node processes share Node's ordinary compilation cache within a group;
this avoids repeatedly compiling the built CLI's modules. The cache is disposable
and removed after the file. Other executables can ignore that environment setting.
GitHub mutation spacing, clocks, process timeouts and quality gates are unchanged.

The triage recording uses an assignment timestamp ahead of the replay clock.
This exercises the clock-skew clamp and keeps its observed age at zero without
adding a production clock override; lifecycle tests cover nonzero counters.

## Warm fixture responder (#401)

Each CLI invocation still starts a fresh built executable with its own startup,
stdin, stdout/stderr and exit status. The fake `gh` and optional process commands
now use a POSIX shell client and a scenario-local FIFO to ask the test worker to
interpret the same recorded response logic. This removes a Node startup for every
fixture request. Arguments use NUL delimiters, stdin remains bytes in a file, and
the client returns the responder's stdout, stderr and exit code. Ordered request,
payload, cursor and process-argument checks remain unchanged. The responder never
forwards a request; unknown requests still exit 99. Each scenario owns its files,
watcher and FIFO descriptor, closed before its sandbox is removed, including on
failure. Holding the FIFO read/write in the worker prevents a missing client from
blocking the worker's event loop. One native `mkfifo` setup call replaces many Node
startups; no server or network connection is used.

Unit tests retain Vitest's default per-file isolation. The SSR dependency optimizer
prebundles Zod, YAML and GraphQL so isolated workers import fewer third-party
modules. Application source remains instrumented and transformed normally; the
coverage scope and thresholds are unchanged.
