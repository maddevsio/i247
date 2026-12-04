## Summary

Describe the problem and resulting behavior in one or two sentences.

Closes #N

## Readiness

| Criterion | Status | Evidence | Remaining work / owner |
| --- | --- | --- | --- |

## Expected contracts

Link the approved task scenarios. For each verified scenario, give the
triggering condition, channel or recipient, and verification command or run.
Put the observed output in a fenced code block and preserve its line breaks.
For templated output, show the fenced template with named variables. Explain
what each variable means and when optional lines appear, and include a concrete
observed example. Identify scenarios still awaiting independent verification.

For each new or changed data format, link the approved schema or specify the
fields, their types, whether they are required or optional, allowed values, and
any defined defaults. Include a fenced example of the resulting data.

For i247-managed PRs, move the contract evidence to Notes or link an issue
comment from Notes, then remove this heading before running `i247 task-impl`.

## Notes

Name material limits in a few lines. Publish per-AC evidence with i247 task-impl;
refresh facts with i247 pr-status-update.

## Final acceptance

- [ ] Full CI green on exact head
- [ ] Independent review passed
- [ ] Product acceptance passed
