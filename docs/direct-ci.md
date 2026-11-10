# Direct CI verification smoke

Observed through the new `make ci-status` command on 2026-11-10 (UTC), using
existing authenticated gh access and the sample repository/workflow configuration.
These historical hosted results verify their named revisions, not the CI command's
own implementation revision or unrelated capacity/quality work.

- At `2026-11-10T19:03:30.007Z`, exact head
  `76b1764c505af8abcd314692e0bc66a14c036279`, run `42880436956`, attempt 1,
  job `130054955324` (`check`, `fleet-ci-01`, labels `linux,fleet-ci`) returned
  `success/all_jobs_succeeded`. Run created `18:57:42Z`, updated `18:59:36Z`;
  job started `18:57:45Z`, completed `18:59:36Z`. Direct jobs API also showed
  install/check and both post-actions completed successfully before terminal state.
- At `2026-11-10T19:04:04.389Z`, exact head
  `1d819018306898f4452f3aae4ea1f08276ccd8eb`, run `42879409628`, attempt 1,
  job `130051348334`, same runner/labels, returned
  `failure/unsuccessful_conclusion`. Run updated `18:53:21Z`, job completed
  `18:53:20Z`. The inherited CI record documents exit 132 before tests; this
  command reports source conclusions and does not infer an exit code.

Sources: https://github.com/maddevsio/project-24-7/actions/runs/42880436956 and
https://github.com/maddevsio/project-24-7/actions/runs/42879409628.

Deterministic tests cover empty discovery/jobs, missing required jobs, queued and
running/post-action states, cancellation, failure/skipped/neutral/timeouts,
wrong SHA/workflow/run/job/attempt, incomplete lists, current PR head/merge ref,
API/auth/process/JSON/schema failure, strict selectors and DB-free CLI output.
The implementation's actual complete gate is recorded against the final commit
in task evidence; independent review and product acceptance are separate owners.
