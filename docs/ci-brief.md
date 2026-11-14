# Generated check results

`i247 ci-status --project example --sha <full-sha> --ref <branch>` adds a `brief` to native
CI observations; `pr-check` returns `ciBrief`. Neither command starts or retries CI.
The required Actions job is `check`. Text shows `queued <duration>` (seconds since
run creation) while the exact-SHA run is queued. Run the configured local gate (`make quick` for `ci.localCheck: quick`, otherwise
`make check`) while queued and report the result for that SHA; hosted CI is still required.

The report names the exact SHA, run and attempt, ordered stage results, durations,
available metrics, bounded failure diagnostics and evidence links. Missing metrics
stay unavailable; interrupted stages stay unknown. Exit status decides success,
not log text. Gate order comes from the package check script.

The [workflow](../.github/workflows/check.yml) invokes named `make ci-check`
phases for identity, planning, installation, each gate and summary. Summary runs
even after failure and produces one Actions summary from the same structured data.
Result and log artifacts are retained for seven days. Only machine-readable test,
coverage and JSCPD reports supply counts; old metric files are cleared first.

The observer verifies native workflow/SHA/job/attempt identity before reading an
optional bounded report. Missing, stale or malformed reports cannot claim success.
Pending native CI stays pending even if a report says passed. Older verified green
runs remain usable, with unavailable structured details reported as unknown.
See [manual CI](manual-ci.md) and [npm cache](npm-cache.md).
