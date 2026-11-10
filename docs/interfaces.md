# Agent and operator interfaces

Build with `make build`. Start a role-bound MCP process with `make mcp` and
`CONFIG`, `DB`, `ROLE`, `SESSION` Make variables. Its stdout contains MCP only;
the build output goes to stderr. The operator chooses the identity at process
startup. Calls have no role/session override. An unrestricted external shell is
outside this local trust boundary.

Equivalent direct command:

```sh
node dist/main.js --config examples/factory.yaml --db .state/factory.sqlite \
  --role coordinator --session director serve
```

Replace `serve` with `tools` to inspect that identity's tools, or with
`call TOOL 'JSON'` to execute one. CLI and MCP share input schemas and domain
authorization. Run `make demo` for a temporary-database lifecycle through the
sample process; its check evidence is explicitly a demonstration fixture, not a
claim that an external project command ran.

## Tools

| Tool | Arguments | Responsibility |
| --- | --- | --- |
| `production.overview` | `{}` | Read tasks, launches, sessions and audit events |
| `task.create` | `requestId, projectId, processId, title` | Idempotent manual intake |
| `assignment.claim` | `taskId` | Claim the current stage |
| `work.submit` | `taskId, revision, summary` | Submit implementation |
| `check.record` | `taskId, revision, passed, command` | Record a check result |
| `review.record` | `taskId, revision, approved, summary` | Submit independent review |
| `acceptance.record` | `taskId, revision, accepted, summary` | Submit acceptance |
| `task.advance` | `taskId, expectedVersion, transition` | Apply configured evidence gates |
| `task.stop` | `taskId, reason` | Stop work and end assignment |
| `task.resume` | `taskId` | Coordinator resumes stopped work |
| `launch.request` | `taskId, requestId` | Persist launch intent |
| `launch.bind` | `intentId, threadId, link` | Register an actual T3 dialogue |
| `capacity.snapshot` | `{}` | Configured profiles; quota unknown without provider |
| `context.get` | `taskId, topic, offset, limit` | Bounded project context |

Discovery lists only configured capabilities. Domain calls independently enforce
assignment ownership and revision/state requirements. Input objects reject extra
properties. `check.record` records the specialist's attestation; this prototype
does not run or authenticate an external CI system.

Topology observers support only `production.overview` and `capacity.snapshot`.
Project context reads require an owned stage assignment, so `context.get` belongs
to specialist stage roles and is rejected for topology observers.

Context pointers refer to files relative to the configured project root. Both
lexical paths and resolved symlinks must remain in that root. Reads return up to
8192 bytes, total size, a SHA-256 hash of the whole file and the next byte offset.
Byte ranges may split UTF-8 characters, so request text at sensible boundaries.
The hash identifies the read source; the project remains a trusted local working
tree, not a filesystem sandbox.

## T3 launch handoff

1. Coordinator calls `launch.request` with a stable request ID.
2. It calls T3's real `t3_thread_launch`, using the intent ID as
   `clientRequestId`, the configured T3 project and execution profile, and a
   focused task/context prompt. This creates a top-level dialogue, not a child
   delegate. Retry an uncertain launch with the same request ID.
3. It calls `launch.bind` with the returned thread ID and raw `t3-thread://` URI.
   T3 may return a Markdown link; pass its URI target as `link`.
4. The specialist uses the intent's role and session ID for its factory MCP
   connection, claims the assignment and reports its result. The user can speak
   directly in that dialogue.

SQLite persists the intent before T3 is contacted. Repeated binding is
idempotent. The factory does not pretend it launched a thread or guarantee
exactly-once external effects. Configure T3/MCP credentials in the operator's
runtime; this repository never stores them.
