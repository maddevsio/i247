# Agent intent preflight

After changes to briefing, AGENTS.md, role context or workflow configuration,
and during cold-start benches, the coordinator runs one fresh agent per configured
role through these briefing debugging modes. T3 launches the agents; i247 never launches them.

1. Run `i247 briefing --role X --project P --issue N --dry-run` with the
   installation's config and save stdout as prompt.txt. This includes the full live briefing, declared context
   pointers, current task stage/prerequisites and role-scoped command help.
2. Give that prompt to a fresh T3 agent. Keep it in test mode: it must reply only
   with its intended reading, ordered commands and conditions, publication/stop
   points and question recipients. It must not execute the checklist.
3. Save its reply as `checklist.md`. Run
   `i247 briefing --role X --project P --issue N --check-plan checklist.md`.
4. Attach the prompt, checklist, report and observed findings to the task issue.
   Route fixes through the coordinator, then repeat the affected role's bench.

The check is a literal text sensor, not an independent decision or an execution
gate. Write commands as i247 followed by the literal verb (installed paths ending in i247 work too),
file paths literally, and contacts as `ask coordinator`, `inform user`, etc.
Negative human-contact clauses such as `never ask the user` are ignored.
The report lists missing expected commands/reading, forbidden known verbs,
unknown verbs, extra reading and wrong contacts. JSON output is available with
`--format json`. Review ordering, timing, publication and stop conditions manually;
a passing text report does not prove those aspects of intent.

Allowed verbs use role command help. Required stage verbs use resolved workflow
ownership and criterion sources, including configured decision purposes and the
delivery owner. All stages owned by the role are checked, conditional on assignment
and live task prerequisites; merely naming a later step does not authorize it.
Declared project context documents and role context paths supply expected reading;
context.directory is an on-demand directory. Extra reading is reported for human
inspection. Human-contact rules distinguish none, inform and ask. Agent questions
go to the configured coordinator, or the configured supervisory role for the
coordinator (the operator when there is no supervisory role).

The live bench is post-merge and owned by the supervisor. Run the configured
roles (implementer, reviewer, acceptor and coordinator in i247) on a real issue;
acceptance remains disabled for implementation delivery. Each fresh agent receives the generated
prompt and returns a checklist without executing it. Expect a complete,
role-appropriate checklist to report PASS; preserve FINDINGS for actual mismatches
and file them rather than modifying the checklist to hide them.

When no workflow model is configured, only bootstrap/status commands and configured
reading are required; stage expectations remain unavailable. The prompt retains
the legacy briefing's decision and publication guidance for manual inspection.
