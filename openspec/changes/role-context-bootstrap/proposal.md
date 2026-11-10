# Role startup context and JSCPD dead-code gate

## Why

Specialists should bootstrap through a stable command instead of requiring a
coordinator-written prompt. The installed JSCPD supports real dead-code analysis
and should replace the separate previous scanner without weakening acceptance.

## What Changes

- Add self-sufficient read-only `make context-get ROLE=... PROJECT=... [CONFIG=...]`.
- Generate bounded role instructions, policies, tools, process rules and context pointers.
- Treat extra task context as optional subordinate input without authority.
- Encode the narrow coordinator operating policy: owned native T3 wakeup, event-driven reconciliation and advancement, short specialist bootstrap handoffs, and user intervention.
- Preserve accepted Fleet process salvage as provenance without implementing its proposed overlay.
- Replace the previous scanner with a separate JSCPD dead-code run rejecting any finding and empty scans.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `factory`: role startup guidance and uncompromised JSCPD gates.

## Impact

Small TypeScript bootstrap module, CLI/Make entry, tests and documentation.
Production identity, assignment-owned context, manual intake and native T3
execution remain in place. No task-source selection, API client, scheduler,
agent loop, quota-provider choice or UI is introduced.
