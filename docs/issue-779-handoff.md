# Issue 779: one-shot known predecessor handoff

Run this historical migration only as the authorized supervisor, after guarded
delivery and confirmation from the operator that no competing writers remain.
This task artifact has no automatic caller or registered command. Keep scheduler
launchers quiescent from capture through the single replacement start. Do not
reuse this procedure for an unknown process, another installation or an empty
abandoned lock. A refusal requires inspection; do not edit state to bypass it.

Use the verified delivered release containing `src/schedules/issue-779-handoff.ts`.
Its compiled helper is `dist/schedules/issue-779-handoff.js`. Existing core-state
authorization and operator binding apply. No config adoption is recorded here.
From a reviewed source checkout, the equivalent manual entry is
`npm run --silent handoff:779 -- <stage> <same arguments>`. Nothing invokes it automatically.

1. Identify the actual known legacy scheduler from its controlling launcher.
   While it is still running, capture its verified instance, installation,
   exact PID-only guards. Retain the output unchanged. Installation configuration
   provenance must already be bound; this helper does not repair or adopt it.
2. SUP gracefully stops that exact predecessor. Obtain its controlling parent's
   or service's actual EXIT 0 receipt and confirm normal lock release. A missing
   PID/stat alone is UNKNOWN, not an exit receipt. Never remove `schedule.lock`.
3. Snapshot final receipts AFTER confirmed EXIT, allowing the active pass to
   finish after the pre-STOP capture. Retire these final readbacks through
   existing `schedule bind`, using each receipt's
   declared owner and registered session. Preserve every captured field except:
   `enabled: false`, `nextRunAt: null`, `availability: observed`, `observedAt`
   equal to the actual EXIT observation and `source` equal to EXIT provenance.
4. Invoke the helper once. It compares the installation, operator, guard records
   and native disabled readbacks inside `coreStore.update`, requires the lock
   already absent, deletes only the two captured guard keys and saves once.
   It does not signal processes, infer death or write receipts/STOP/dedupe/history.
5. Start exactly one scheduler through the installed normal entry. STOP remains
   intact; any OWNER resume is separate. Verify singleton, actual current receipts,
   scheduled delivery and fresh observed team evidence.

Set absolute paths from SUP's verified activation/identity receipts:

```sh
release=/absolute/verified/delivered-release
config=/absolute/primary/i247.yaml
actor=/private/operator.json
capture=/private/779-before-stop.json
exit_receipt=/private/779-confirmed-exit.json
stopped=/private/779-final-readback.json
predecessor_pid=12345  # replace with the actual controlling launcher's known PID
provenance='Replace with the recorded owner approval and controlling-launcher reference'
```

`operator.json` contains the actual `{ "role": "…", "sessionId": "…" }` binding.
Capture BEFORE process STOP:

```sh
node "$release/dist/schedules/issue-779-handoff.js" capture \
  "$config" "$actor" "$predecessor_pid" "$provenance" "$capture"
```

After actual confirmed EXIT, its private receipt must contain `pid`, `instance`
(the captured instance), `code: 0`, `signal: null`, `observedAt` and actual
controller/service `provenance`. SUP supplies these observed facts; the helper
cannot authenticate a fabricated controller receipt. The trusted operator
boundary is the same explicit provenance boundary used by native receipt binding.

Capture the final readback without saving core state:

```sh
node "$release/dist/schedules/issue-779-handoff.js" snapshot \
  "$config" "$actor" "$capture" "$exit_receipt" "$stopped"
```

For each `stopped.receipts` entry, create observed-disabled JSON as described above.
Never bind the older pre-STOP contents over a pass that finished during shutdown:

```sh
/absolute/installed/i247 --config "$config" schedule bind \
  --role DECLARED_OWNER --session REGISTERED_OWNER_SESSION \
  --input-file /private/exact-disabled-receipt.json --format json
```

Then retire only the captured guards:

```sh
node "$release/dist/schedules/issue-779-handoff.js" retire \
  "$config" "$actor" "$stopped"
```

Check helper EXIT 0 and the exact retired keys before this separate start:

```sh
/absolute/installed/i247 --config "$config" schedule loop --format json
```

Do not automatically retry a refused or repeated handoff. Changed/missing guard
records, native receipt mismatches, identity changes or any existing lock abort
before a save. Foreign guards, STOP, obligations, bindings, adoption and all
receipt/history/dedupe data are preserved. The core writer lock serializes core
updates; SUP must maintain the quiescent scheduler boundary across apply→start.

Regression coverage exercises capture, snapshot and retirement with controlled
scheduler and filesystem boundaries. The procedure requires the actual
controller exit receipt and disabled schedule readbacks for the installation
being migrated.
