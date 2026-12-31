# Comparing implementer profiles before assignment

Start with a periodic report for one project, its implementer role and one task
category recorded at intake (for example, bug fixes). Compare recent assignments
in that category under the same review policy. Record recommendations alongside
actual assignments before considering a change to the configured order.

## 1. What each option would suggest

Suppose approved profiles A and B are both eligible, in that order. Assume all
40 fixes reached approval with complete review histories and unchanged scope.

| Evidence from the example | A | B |
| --- | ---: | ---: |
| Approved fixes | 20 | 20 |
| First patch | 8 min | 12 min |
| Approved at first review | 12/20 (60%) | 18/20 (90%) |
| Fixes needing another round | 8 | 2 |
| Attributable return rounds | ≥8 | ≥2 |
| Median start to approval | Unknown | Unknown |
| Measured cost per approved fix, including retries | Unknown | Unknown |

**Report only.** The sensor shows B got six more fixes through on first review.
The supervisor could recommend putting B first for this category. The
coordinator still gets A as the first eligible suggestion. The example gives
no counts of second or later returns and no approval times or charges. It
cannot settle whether A's four-minute head start pays for its rework.

**Opt-in ranking.** Apply the existing [quota and cooldown rules](adr/active/provider-quota-worker-candidates.md)
to owner-approved candidates first. Prefer B if recent comparable samples
consistently show both its higher first-pass rate and fewer attributable rounds
per task (for example, if each returned fix above needed just one round).
Report the counts and reason with the recommendation. On the supplied totals
alone, the round counts and consistency across periods are unconfirmed, so keep
A first. With B on cooldown, only A qualifies regardless of B's history.
With no eligible candidate, preserve the existing coordinator notice.

## 2. Evidence behind the comparison

**Confirmed outcome.** Join the actual ADE launch receipt (provider, model,
effort and relevant options) to the implementer's assignment, session and
authored candidate. Use [independent review evidence](adr/active/owned-exact-revision-evidence.md)
for that assignment and exact revision. Follow successive revisions within
the same assignment and requirements. Count each reviewed head once using its
valid verdict, even after replay. A changes request on one head followed by
approval of the next adds one approved task, one return and zero first-pass
approvals. Report both approved sample size and the number with complete
review histories used for first-pass and return rates.

**Partial evidence.** Measure wall time from the recorded execution start to
the independent review approval of the candidate. Use [existing timing facts](../src/sensors/lead-time.ts)
and exact-head check and review timestamps to show CI wait and review wait
where their boundaries are visible. Allow overlap when review runs during CI.
Missing boundaries stay unknown. Compute median elapsed time over timed tasks.
For fully metered approved tasks, sum assignment-specific charges through
approval, including all attempts, and divide by the number of those tasks.
Show the measured denominator for each metric. Shared quota consumption cannot
price a task. Use time and cost to break a quality tie only with comparable
coverage and a consistent advantage.

**Ambiguous outcome.** Show excluded task counts separately by reason, including
stops, reassignments, changed requirements and missing authorship. A requested
profile or launch hint alone cannot identify the implementer. Separate CI
outages and base-only reruns from attributable returns. Exclude a comparison
when another worker's contribution or an external delay cannot be separated
for the metric in question.

## 3. First experiment

Before collecting outcomes, choose a recent window, minimum sample per profile
and meaningful difference with the owner. At each assignment, record the
category, eligible profiles in configured order, each option's recommendation
and its evidence as of that instant in evaluation notes. Keep today's assignment
behavior. Add the actual launch and independent outcome when available.

Across successive windows, compare how often recommendations differ and
inspect their evidence, exclusions and measurement coverage. Outcomes describe
only the profile that ran. Keep configured order for small, stale, conflicting
or inconclusive samples. The owner can then decide whether to change order or
evaluate opt-in ranking. The experiment needs no CLI or storage contract change.
