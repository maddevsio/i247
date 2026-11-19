# CLI output compatibility

Standalone product HTML views have been removed. `--format html` is no longer
supported by `board`, `capacity`, `github-inventory` or
`config reference`. These commands no longer generate temporary HTML files or
print a generated view path. Integrations selecting HTML must change their
requested format.

Use the existing text or JSON output for board, capacity, GitHub request
inventory:

```sh
i247 board --project i247 --format text
i247 board --project i247 --format json
i247 capacity --project i247 --role coordinator --session actual-thread-id --format json
i247 github-inventory --format json
i247 config reference --format md
```

`brief` and `markdown` remain text aliases for ordinary commands. Configuration
reference supports compact text and `md`/`markdown` tables; it does not support
JSON. `config show --project i247 --format json` exposes effective operational
values.

The state command family, `config status`, and `config apply` print human-readable
text by default. Use `--format json` for structured inventories, adoption facts
and operation results. Telegram supports HTML message formatting for scheduled
digests.
