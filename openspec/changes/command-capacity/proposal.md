# Read real advisory capacity from a configured command

## Why

The coordinator currently sees only unknown quota. Fleet already owns a real
local subscription-capacity command, so copying its collectors would duplicate
provider knowledge and credential handling.

## What Changes

- Add an optional external JSON command source with explicit argv, cwd and cache path.
- Return sanitized observed quota windows, resets, source timestamps and freshness.
- Reuse a fresh sanitized snapshot across a dispatch wave and back off failures.
- Expose a concise Make command and retain role-scoped MCP discovery.
- Record the explicitly extended prototype-owner mandate through task 09.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `factory`: optional observed capacity through a bounded local command port.

## Impact

T3 retains provider/model catalogues, launches and schedules. Fleet retains its
collectors, provider cache/backoff and credentials. Capacity is advisory, not a
readiness gate or automatic model selector. No daemon or task source is added.
