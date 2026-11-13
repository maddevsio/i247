# Native issue metadata

Task hierarchy uses GitHub sub-issues. `--parent '#12'` creates a parent relation;
`--depends '#13,#14'` means those issues block this task; `--blocks '#15'` means this
task blocks #15. Parentage by itself does not block admission. Native mutation targets must remain
in the configured repository; existing cross-repository relations are observed
and retained until a separately authorized reconciliation. All prerequisites
must be observed closed before a task becomes ready. Incomplete native data or a missing native issue type
refuses admission. Closed-task recovery still verifies the existing exact-revision
delivery evidence; native closure grants no acceptance.

`--type Task|Bug|Feature` selects an enabled organization issue type.
`--priority critical|high|medium|low` selects the organization's Priority field:
critical maps to Urgent. Configuration retains numeric ranks and the three policy
switches; a custom name declares `option: Exact native option name`. Organization
admins manage definitions; factory commands refuse missing definitions instead
of creating them. Ready, waiting, backlog, ownership and PR state remain labels.

New task INPUT contains the four task sections only. Native relationship switches
replace the header table. For edits, omission preserves a native value;
`--parent —`, `--depends —` and `--blocks —` explicitly clear that relation. Read-only
previews use `--dry-run`. Found in remains discovery provenance, separate from
hierarchy and blocking relations. Native task publications retain owner-bound plans under
`.state/native-metadata`; keep that directory across retries and restarts and out of Git.
