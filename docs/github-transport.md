# GitHub transport and budgets

The design and per-verb baseline are recorded in
[issue #278](https://github.com/maddevsio/project-24-7/issues/278#issuecomment-6832260708).
`make github-inventory FORMAT=json` reads the same reviewed budget rows used by
the publication budget tests. It performs no GitHub requests. A variable row is
not a zero budget: its work depends on pages, candidates, retries or transitions.

The client separates request invocations by REST and GraphQL transport from
GraphQL primary points. Owned GraphQL queries include `rateLimit.cost`.
Legacy CLI merge/close calls have opaque GraphQL cost and report `+unknown`;
that is also used when a failed/partial response cannot establish charged cost.
Do not subtract account-wide remaining observations to estimate one command's
cost: other sessions use the same credential. CLI subcommands may perform more
than one HTTP request internally; their invocation count is not an HTTP trace.

`capacity.github.graphqlReserve` on each project configures the GraphQL reserve
(default 1500). Admission checks it independently of the core reserve, retaining
the configured priority authority to use reserves. Equality passes; a known
observation below the reserve refuses. Missing quota stays unknown. Capacity
reports each bucket with its own remaining, limit, reset, reserve and status.

All process and binary-download boundaries are centralized in `github-native.ts`.
`github-process.ts` supplies accounting, sanitized failures and bounded REST read
retries. The dependency-free authentication entry point and CI identity check
use this same boundary before npm installation. They do not import application
schemas or GraphQL dependencies. Query/mutation handling continues through
`githubGraphqlRequest(query, variables)`; no second GraphQL client was added.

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
- The initial live comparison exposed reversed finding order. Explicit
  `CREATED_AT DESC` restored the REST ordering before the matching comparison.

These observations do not substitute for exact-head quality gates, independent
review, or product acceptance. Unit tests control process, filesystem and clock
boundaries; the live probes are separate read-only evidence.
