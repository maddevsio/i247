# CLI output compatibility

Standalone product HTML views have been removed. `--format html` is no longer
supported by `board`, `capacity`, `owner-report`, `github-inventory` or
`config reference`. These commands no longer generate temporary HTML files or
print a generated view path. Integrations selecting HTML must change their
requested format.

Use the existing text or JSON output for board, capacity, GitHub request
inventory and saved owner reports:

```sh
i247 board --project i247 --format text
i247 board --project i247 --format json
i247 capacity --project i247 --role coordinator --session actual-thread-id --format json
i247 github-inventory --format json
i247 owner-report --input-file report.json --format json
i247 config reference --format md
```

`brief` and `markdown` remain text aliases for ordinary commands. Configuration
reference supports compact text and `md`/`markdown` tables; it does not support
JSON. `config show --project i247 --format json` exposes effective operational
values.

Owner reports still validate saved facts without collecting new observations.
Their optional `board`, `capacity` and `tasks` snapshots remain available through
text/JSON output. Board classification, data collection, sensors and scheduled
digests retain their existing consumers. Telegram's HTML message formatting is
an independent transport feature and remains supported.
