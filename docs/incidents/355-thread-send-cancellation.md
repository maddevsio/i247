# T3 report for supervisor submission: queued thread sends return synthetic owner STOP

Final report text prepared for the supervisor to file with T3 maintainers.
It has not been posted outside this repository. Factory tracking: [#355](https://github.com/maddevsio/i247/issues/355).
Investigation base: `2752ddc9` (2026-11-13). No host transport code was changed.

## Observed result and limits

The failure is visible at the T3/Claude tool boundary, outside factory CLI
execution. Two queued sends return the identical standard STOP diagnostic and
then succeed with byte-identical input, including clientRequestId. This supports
bounded same-request recovery. It does **not** establish why the host cancelled
those calls. Incoming agent messages overlap the failures, but timing alone does
not prove causation, steer mode, permission denial or a tick scheduling defect.
There is insufficient evidence to justify changing cadence or agent routing.

The activity API provides updatedAt, not tool start times or a cancellation
actor/reason. Subagent entries can have much later updatedAt than their timeline
neighbors. Position order alone is therefore not chronological proof. No real
owner stop message is visible in the windows below; absence from these windows
is not a claim about all owner activity.

## Read-only evidence

Source: [coordinator activity](t3-thread://v2/5f46fbca-43e3-4d86-a47e-b8ce2c080c7a/mcp:launch:0d2e415afb17d4136c5daf286bcc65d38094bd6fdec21aea156faf8660e03af0).
Read using `t3_thread_read`, `view: activity`, pages of at most 20 items.
All dates below are 2026-11-13 UTC. Tool IDs below have the common prefix
`turn-item:provider:claudeAgent:native-item:`; positions are navigation hints.

| UTC updatedAt | Position / tool suffix | Observation |
| --- | --- | --- |
| 07:21:32.381 | 12472 | Scheduled coordinator tick arrives. |
| 07:22:01.084 / 07:22:52.384 | 12476 / 12484 | Delegate completion notifications (acceptor-304 / reviewer-304). |
| 07:24:07.270 | 12503 / `toolu_01LdAFJDt5hMZdtkxp6UPvBA` | delegate_task interrupted before a result; same-key launch succeeds at 07:24:18.616 (12505). Separate tool, same boundary symptom. |
| 07:25:44.298 | 12515 | Agent acceptor-337 assessment message overlaps the failing group. |
| 07:26:00.777 | 12513 / `toolu_01C6n6aqhfrmv7pca6DBNEMB` | Send `reviewer-337-assigned` returns STOP. Mode omitted. |
| 07:26:00.777 | 12514 / `toolu_016G62q2QA5oF4aHZWEHaSSF` | Send `337-pr-body-stale` returns STOP. Mode omitted. |
| 07:26:07.372 | 12518 | Incoming reviewer-337 finding. |
| 07:26:09.325 | 12517 / `toolu_01SbZpZ9mxxCh2SJa5u8vjjA` | Retry of `337-pr-body-stale` interrupted; message was edited despite retaining key. |
| 07:26:09.325 | 12519 / `toolu_013ZzX7bSSXc2TLMTF9ioieJ` | Retry of `reviewer-337-assigned` returns STOP; message also edited. |
| 07:26:29.809 | 12525 / `toolu_01GuZHu13kYrioiVmE5DVQ9F` | Separate reviewer-304 send interrupted before result. |
| 07:48:05.525 | 12755 | Incoming reviewer-337 status message. |
| 07:48:26.675 | 12753 | Factory task-assign command completes. |
| 07:48:26.678 | 12754 / `toolu_013UMUPnQDmYe4spnw2xSQad` | `acceptor-316-publish-2e8f66a`, explicit queue, cancelled with STOP. |
| 07:48:37.462–07:48:51.101 | 12756–12758 | Three incoming implementer messages. |
| 07:49:29.908 | 12760 / `toolu_01LyRsRQ3ZFCrNQF9PYhyrpX` | Exact same input as 12754 succeeds: delivery started. |
| 07:58:42.380 | 12860 | Scheduled tick; this establishes surrounding activity, not a cancellation cause. |
| 08:40:25.937 | 13236 | Incoming reviewer-341 APPROVE report. |
| 08:40:26.351 | 13235 / `toolu_01YGMFT77gtewAJgU94QvNb6` | `304-merge-4c80469`, queue, interrupted. Exact-input retry succeeds at 08:40:34.419 (13238). |
| 08:40:48.410 | 13242 | Incoming reviewer-316 APPROVE report. |
| 08:41:08.807 | 13241 / `toolu_015H1kf1qdPe8pMJgqjvn7qj` | `acceptor-341-publish-36fa6de`, explicit queue, cancelled with STOP. |
| 08:41:14.581 | 13244 / `toolu_01JuAiHpLK8PJjVfVdhNx4gz` | Exact same input as 13241 succeeds: delivery started. |
| 08:43:14.590 | 13268 / `toolu_01DtF8hmbATD3kTzvuLJTR8M` | Another explicit-queue send interrupted before result. |

The two byte-identical recovery pairs above rule out malformed payload as a
sufficient explanation. The earlier retries changed payload and cannot establish
idempotent recovery. The ~08:00 issue timestamp is approximate; the independently
verified STOP pair nearest it is 07:48, not an invented 08:00 cancellation.

## Diagnostic

The cancelled tool output is:

> The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.

Other failed sends report interruption before a result and explicitly state that
server execution may or may not have completed. Neither response proves absence
of delivery. Recipient completion is separate from delivery acknowledgement.

## Minimal reproduction recipe for host maintainers

This is a candidate concurrency recipe backed by the incidents, not a claimed
deterministic reproduction. No live messages were sent during investigation.

1. Use a Claude coordinator with two disposable recipient threads and automatic
   tool execution. Keep host/provider versions and approval mode in the report.
2. Have one recipient send progress while the coordinator calls:

   ```json
   {"threadId":"<other disposable recipient>","clientRequestId":"stop-repro-1","message":"Record receipt of stop-repro-1 only.","mode":"queue"}
   ```

3. Also exercise a scheduled tick/delegate completion during the call. Repeat
   with those inputs absent to separate correlation from cancellation cause.
4. If the call returns STOP/interruption, replay the exact same JSON once. Inspect
   recipient activity read-only for the request/message and compare delivery IDs.
   Do not change text or allocate a new request ID on the retry.
5. Expected: queue delivery or a structured cancellation cause, with actual owner
   stops distinguished from synthetic tool errors. Observed: STOP followed by
   successful same-input retry in the two historical pairs above.

Host maintainers need to correlate run cancellation/abort signals, approval
results and incoming-message mode with these item IDs. The activity view does
not expose those internals, so a transport root cause remains unproven.

## Factory containment and acceptance handoff

Initial sends must carry a stable clientRequestId. If a failed original send
had no ID, the hook forbids retry and reports delivery unknown. For an original
send with an ID, the briefing hook performs one silent recovery attempt with
identical arguments and key; only a second failure is escalated, with both item IDs and delivery
unknown. A real owner pause/stop takes precedence. No generic factory writes,
launches or unrelated tools gain automatic retry authority from this hook.

This is the explicitly scoped briefing-hook option, not a programmatic transport
wrapper: factory CLI does not own T3 tool invocation. It cannot guarantee host
exception interception or exactly-once execution. There is no executable factory-side send/retry/report code path: the factory
only produces briefing text, while the host agent invokes t3_thread_send directly.
Consequently there is no owning function to exercise with injected cancellations;
a test simulating that behaviour would create a parallel test-only transport.
Tests verify the guidance, including the no-ID prohibition, reaches all role
briefings and inline decision output; they do not prove retry behaviour.

AC-02 is explicitly staged post-delivery acceptance: after delivery, a coordinator session of at least one
hour must record start/end, candidate/runtime revision, recovered attempts and
second failures in a comment. No such post-delivery result is claimed here.
