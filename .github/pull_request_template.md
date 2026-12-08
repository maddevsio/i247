## Summary

Describe the problem and resulting behavior in one or two sentences.

Link a related issue, if any. Use `Closes #N` if merging this PR should close it.

## Verification

List the commands you ran and their results.

The sections below are for i247-managed PRs. Outside contributors can remove
them. Maintainers coordinate review, full CI and product acceptance.

## Readiness

| Criterion | Status | Evidence | Remaining work / owner |
| --- | --- | --- | --- |

## Expected contracts

Link the approved task scenarios. For each verified scenario, give the condition,
channel or recipient, and verification command or run. Include the observed output
in a fenced code block with its original line breaks. For templated output, include
the fenced template, define each named variable and when optional lines appear,
and give a concrete observed example. Identify scenarios awaiting independent
verification.

For each new or changed data format, link the approved schema or list the fields,
types, required or optional status, allowed values, and defaults where defined.
Include a fenced example of the resulting data.

<!-- For i247-managed PRs, put this evidence in Notes or an issue comment linked
from Notes. Remove this heading and its guidance before running i247 task-impl. -->

## Notes

Name material limits in a few lines. Publish per-AC evidence with i247 task-impl;
refresh facts with i247 pr-status-update.

## Final acceptance

- [ ] Full CI green on exact head
- [ ] Independent review passed
- [ ] Product acceptance passed
