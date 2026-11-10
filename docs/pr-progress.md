# Owned PR progress

Use the configured contract for the issue, and a current canonical assignment
bound to the worker's trusted role and session. Save the worker's actual facts
in a JSON file, replacing the placeholders below. `expectedVersion` is the
observed issue BODY version; the request ID must stay stable when retrying the
same operation. A passed outcome requires a real evidence URL. Never record
another role's review or acceptance.

```json
{
  "projectId": "sample", "issue": 25, "expectedVersion": 1,
  "requestId": "unique-progress-request", "action": "progress",
  "pr": 29, "workCycle": 1,
  "progress": {
    "sha": "replace-with-exact-40-character-head-sha",
    "reason": "current wait", "next": "next action", "trigger": "next event",
    "evidence": [], "slices": [],
    "outcomes": [{"id": "RETIRE-CHANGE", "verdict": "pending", "summary": "current result", "evidence": []}]
  }
}
```

The assigned worker runs `make task-update ROLE=implementer SESSION=<trusted-session> INPUT=<progress-json-file> CONFIG=<factory-config>`.
It records the owned result before invoking the scoped PR check and publisher.
Inspect the issue and PR before retrying an uncertain operation with the same
request ID. For a read-only view use `make pr-status PR=29 CONTRACT=openspec-retirement`;
the sole PR body writer can explicitly run `make pr-check PR=29 CONTRACT=openspec-retirement SHA=<full-head>`.
Missing or unsupported evidence remains unknown; no command grants acceptance.
