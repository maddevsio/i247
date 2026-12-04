# Generated check results

`i247 ci-status --sha <full-sha> --ref <branch>` adds a `brief` to native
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
Without a structured report, failure diagnostics include up to 30 lines from the
failing step: recent error markers (`Error`, `error:`, `FAILED`, `✘`) with nearby
context, or the final lines when no marker matches, plus the job URL. Text and
JSON retain the same diagnostic. Completed-job log reads are reused within the
command, including across wait observations and the final result.
Pending native CI stays pending even if a report says passed. Older verified green
runs remain usable, with unavailable structured details reported as unknown.
See [manual CI](manual-ci.md) and [npm cache](npm-cache.md).

The tests phase adds a Vitest progress reporter without changing test selection.
Its check output shows file/test counts and elapsed time; a 15-second heartbeat
names running files and their elapsed times. `ci-status --wait` reads that output
from verified running jobs. Checks API failures retain local progress and never
change the test verdict. The workflow token needs `checks: write` for this output.
Completion writes final local evidence synchronously, aborts outstanding telemetry,
and does not wait for the network. Final counts also appear in the job summary. The check artifact retains
`test-progress.json`: the latest line, whether it is final, and completed files
with their state and Vitest duration in milliseconds. SIGINT/SIGTERM and Vitest's
interrupted/failed completion retain the running-file list; a hard kill cannot
execute a final handler, so the last heartbeat remains the available evidence.

## CI timing sensor

`i247 sense --sensor ci-times` reports timing for the latest successful full
candidate and main checks. It uses the identity-bound report and
`test-progress.json` from the verified run attempt. Selective candidates and
short main passes are skipped. Missing artifacts leave timing unknown. The
brief shows seconds and the three slowest stages and test files. JSON retains
millisecond fields and separate `candidate` and `main` profiles.
