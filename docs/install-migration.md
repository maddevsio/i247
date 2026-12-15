# Move an existing installation

Use the [runtime handoff procedure](runtime.md#handoff-with-a-stopped-installation)
to preserve the selected configuration, state and active and previous release
pointers while changing the launcher. Use
[`i247 config show`](operational-config.md) to verify effective settings and
[`i247 briefing`](coordinator-entry.md) to confirm role entry points.

When running outside the target checkout, pass `--config` explicitly. Project
roots and operational file paths resolve against the selected configuration's
directory. Check [schedule configuration](external-schedules.md) before moving
schedule invocations to the new launcher.
