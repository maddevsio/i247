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

## Runtime option renames

- Rename `HARNESS_RUNTIME` to `I247_RUNTIME` wherever the new launcher is
  invoked with an explicit runtime root. Keep the same path.
- Rename the YAML key `harnessSmoke` to `runtimeSmoke` in the configuration
  passed to the new source installer. Keep the same entries. During adoption,
  a temporary installer configuration can point to a separate project config
  that both the retained and candidate releases can read. Keep the old launcher
  settings and config with the retained release for a rollback.

The renames require no move of installation state or the `current` and
`previous` release pointers.
