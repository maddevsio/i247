# Sensor development

Follow the [workflow execution and recovery ADR](adr/active/t3-workflow-execution-and-recovery.md) when adding a sensor or changing its data source.

## Do

- Fetch the records needed for the current run. Use bounded queries and process large inputs in batches.
- Use asynchronous I/O and propagate cancellation to external calls so the T3 event loop stays responsive.
- Set a timeout and report the affected input, the cause, and the command to retry. Report partial results with the records that remain unverified.
- Return structured data from the sensor. Format it as JSON or concise text at the workflow or CLI boundary.
- Prefer portable Node.js APIs. Expose installation-specific timeouts, filters, and query limits through project configuration.

## Don’t

- Scan an entire repository for a single observation or hold all pages in memory.
- Block the event loop with repeated synchronous calls.
- Drop errors or hard-code settings that operators need to configure.

Verify the query limit, timeout, and calling workflow's error transition with controlled external responses. Measure a typical run and confirm that T3 stays responsive during external waits.

The management queue keeps confirmed READY results when a label-history read
fails. Its supervisor receives a message like this once per observed condition:

```text
#43: READY label history unavailable. Workflow will retry. Inspect with i247 task-status --issue 43 --format json.
```

If the queue page itself is unavailable, the workflow reports the failure and
retries the page. A successful observation needs no supervisor action.


If a READY history request for issue #43 times out, report the issue number and
preserve any confirmed results. From the configured project checkout, an operator
can repeat the observation for that issue with:

```sh
i247 task-status --issue 43 --format json
```
