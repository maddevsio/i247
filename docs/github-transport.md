# GitHub transport and budgets

The design and per-verb baseline are recorded in
[issue #278](https://github.com/maddevsio/i247/issues/278#issuecomment-6832260708).
`i247 github-inventory --format json` reads the same reviewed budget rows used by
the owning-command budget tests. Default, `--format text` and `--format json` are
CLI smoke-tested with FORMAT absent from the inherited environment. The command
performs no GitHub requests. Each row names one concrete fixture; pages, candidates,
retries and lifecycle transitions can add work. The tests assert actual boundary
transport, writes, known/unknown primary charges, AST cost and secondary weight.
Coordinator and worker briefing have distinct rows. Queue/delivery rows include
native exact-head CI reads and GraphQL label refresh. Removing a row, retagging a
request or changing its query fanout fails the fixture comparison.

Core and GraphQL costs are known components, with explicit `+unknown` for opaque
CLI or pagination work. Secondary points count each visible read as one and each
visible write as five; opaque CLI internals can add points too. `setup` records its
authentication boundary. `ci-check` records its PR dispatch identity phase; other
phases perform no direct GitHub API work. Runtime install/update wrapper rows
count direct API work only: their child smoke CLIs emit their own counters, and
must be budgeted using their selected task-status, pr-status, capacity and board
scenarios for each smoke entry and revision. Git clone/fetch is Git transport,
separate from the REST/GraphQL API inventory.

The client separates request invocations by REST and GraphQL transport from
GraphQL primary points. Owned GraphQL queries include `rateLimit.cost`.
Legacy CLI merge/close calls have opaque GraphQL cost and report `+unknown`;
that is also used when a failed/partial response cannot establish charged cost.
Do not subtract account-wide remaining observations to estimate one command's
cost: other sessions use the same credential. CLI subcommands may perform more
than one HTTP request internally; their invocation count is not an HTTP trace.

`capacity.github.graphqlReserve` on each project configures the GraphQL reserve
(see [schema defaults](configuration.md#generated-schema-defaults)). Admission checks it independently of the core reserve, retaining
the configured priority authority to use reserves. Equality passes; a known
observation below the reserve refuses. Missing quota stays unknown. Capacity
reports each bucket with its own remaining, limit, reset, reserve and status.

All process and binary-download boundaries are centralized in `src/github/native.ts`.
`src/github/native.ts` supplies admission and accounting; `src/github/process.ts` adds
sanitized failures and bounded REST read retries. The dependency-free authentication entry point and CI identity check
use this same boundary before npm installation. They do not import application
schemas or GraphQL dependencies. Query/mutation handling continues through
`githubGraphqlRequest(query, variables)`; no second GraphQL client was added.

Cooperating processes on one host share `$XDG_CACHE_HOME/i247/github-requests`
(default `~/.cache/i247/github-requests`). Atomic state transitions persist
before effects. A mutation lock spans the entire external request, and the next
mutation starts at least one second after the preceding completion. This also
bounds content creation to at most 60/minute; a rolling history caps writes at
500/hour. A shared ledger bounds 100 concurrent requests, 2,000 GraphQL secondary
points/minute and a conservative 900 REST points/minute across all endpoints.
Retry-After (seconds or HTTP date), exhausted reset headers, exponential secondary
backoff and GraphQL timeout penalties survive restart and explicit command retry.
An older in-flight success cannot erase a newer cooldown. Uncertain writes are
never replayed automatically. Dead publishers retain their request lease until
the subprocess timeout plus a margin, then stale ownership can be reclaimed.
State holds timestamps, process IDs, transport and charge flags, without tokens,
request bodies or URLs. Corrupt state refuses before effects. These are bounds
for cooperating factory clients sharing this host/cache; other hosts, different
cache roots and unrelated token users remain unknown. Binary attachment fetches
carry no API credentials and are counted as opaque downloads separately.

The recursive boundary scan rejects direct gh process calls, shell exec aliases
(including `execSync('gh api user')`), shell dispatch and direct fetch. Only the
shared primitive may perform these GitHub boundaries.

The board observes open issues, findings and open PRs in one shallow query, then
missing dependency issues and distinct candidate heads in one bulk query.
Nested labels/check suites/check runs have small explicit limits. Every returned
connection must be complete; missing or overflowing observations refuse rather
than silently truncating facts. The AST budget rejects excessive node fanout,
unbounded/variable connection sizes and deprecated owned-query field spellings.
Named fragments are refused so they cannot bypass the fanout calculation.

CI identifies head, workflow file, event, run URL and run attempt in GraphQL.
`CheckRun` has no attempt field. A candidate-only REST attempt/jobs read verifies
membership; GraphQL check results are joined to the exact job evidence URL.
Unrelated PRs do not acquire CI reads. The REST fallback adds one request per
inspected run, so a board with such candidates must report its actual total rather
than claiming a universal three-request limit. Rerun association and collection
completeness remain proof obligations for any future removal of that fallback.

Read-only evidence during implementation, against main
`18841a15aac48f18a89b1bcfe61e9d949dfd0173`:

- A 100-distinct-commit-head query selected at most five suites and ten check runs
  per suite. The connection calculation was 5,500 nodes / six primary points;
  GitHub returned `rateLimit.cost = 6`.
- A separate query over 100 actual historical PRs (139 total) included one
  commit connection per PR. Its estimate was 5,700 nodes / seven primary points;
  GitHub returned `rateLimit.cost = 7`. This read did not create synthetic PRs.
- A matching live board observation produced identical REST and GraphQL JSON and
  text. The GraphQL side used two requests, four primary points and no candidate
  REST fallback; there were no open PR candidates in that observation.
- The correction comparison on 2026-11-13 included four candidate attempt/jobs
  reads. REST and GraphQL JSON matched exactly; the GraphQL board made two
  GraphQL requests plus four candidate-only REST requests, at four primary
  GraphQL points. This exercises live CI candidates rather than the earlier
  empty-candidate observation. The three-request total target still needs the
  missing CheckRun attempt membership field; no wider REST fallback was added.
- The initial live comparison exposed reversed finding order. Explicit
  `CREATED_AT DESC` restored the REST ordering before the matching comparison.

These observations do not substitute for exact-head quality gates, independent
review, or product acceptance. Unit tests control process, filesystem and clock
boundaries; the live probes are separate read-only evidence.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.
