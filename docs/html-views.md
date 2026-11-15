# HTML observations

`capacity`, `board`, `github-inventory` and `owner-report` accept `--format html`.
They write a self-contained document in a private temporary directory and print
only its absolute path plus one newline on stdout. Diagnostics stay on stderr.
Pass that path directly to T3 `html_preview`, then `html_render`; no server or
markup editing is needed. Remove the temporary directory when finished.

Existing text and JSON output stay unchanged. HTML capacity and board use exactly
the snapshots collected for those outputs. Unknown quotas remain unknown; the
human presentation shows freshness, credits and banked resets without raw dumps.
Board stages use recorded dependency/label, execution, and PR readiness facts;
an unclassified task stays unavailable. Ready to deliver requires the resolved
PR state, rather than inferring readiness from a closed issue or one passed mark.

The owner report reads saved facts and never performs observations:

```sh
bin/i247 board --project i247 --format json > board.json
bin/i247 capacity --project i247 --role coordinator --session actual-thread-id --format json > capacity.json
bin/i247 task-status --project i247 --issue 295 --format json > task.json
node --input-type=module -e '
import fs from "node:fs";
const read = name => JSON.parse(fs.readFileSync(name, "utf8"));
console.log(JSON.stringify({day: "2026-11-13", board: read("board.json"),
  capacity: read("capacity.json"), tasks: [read("task.json")]}));
' > report.json
bin/i247 owner-report --project i247 --input-file report.json --format html
```

`day` selects a UTC calendar day. Optional `tasks` contains existing task-status
JSON objects, including closed issues when their delivery receipts are needed.
Only `delivery.at` receipts on that day enter the ordered timeline. The report
covers supplied snapshots, not a complete daily inventory. Missing tasks, board,
capacity, PR or CI observations are explicitly unavailable. An empty supplied
list means no matching receipts in that list, not no factory deliveries.
The board's existing data includes open finding rows; a board snapshot without
those rows cannot establish their status. No CI queue or closed-issue discovery
is added: provide task-status snapshots with observed CI and delivery receipts.
`--format json` exposes the validated report snapshot for comparison.

Documents contain escaped data, inline CSS, SVG and tab enhancement JavaScript.
Summary tabs appear first, arrow keys/Home/End navigate tabs, and every section
remains visible when scripts are disabled. Times are relative with absolute hover
text; commit links display seven characters. The header records rendering time.

Quota colours and level names use the selected project's configured thresholds.
Pass `--project id` to select that presentation policy for a saved owner report.
With a multi-project config and no selector, capacity presents each project's
policy in separate tabs against the same supplied observations. Projects without
configured thresholds are identified explicitly. This does not make new quota
observations or combine the projects' policies.

The fluid layout, fixed chart heights and theme-variable colours follow the T3
inline contract.
