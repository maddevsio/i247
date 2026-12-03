# Architecture decisions

Apply the [principles](../principles.md) when recording decisions about context,
sensors, CLI design and project processes; start with a working prototype.
Record decisions and reasons using [the template](template.md). Validate with
`i247 adr check` or `npm run adr` (also included in `make check`).

The id is a unique lowercase slug derived from the title, starting with a letter;
the file is `<slug>.md`. Refer to it as ADR `<slug>` or link to its file.
Create one with `i247 adr new --title "Decision title" --tags cli`.
There is no shared counter or committed list: parallel additions with different
titles touch only their own files. An existing slug is refused, including archives.
Use `i247 adr list` to get the current list, and `i247 adr show <slug>` to read one.

Accepted decisions live in `active/`. Use `i247 adr supersede <old-slug> <new-slug>`
to record reciprocal replacement links and move the old decision to `archived/`.
Use `i247 adr archive <slug>` to deprecate without a replacement. Preserve decision
content and update every reference when renaming; checks reject unknown references.

Reference checks apply the same rules in all scanned files. Bare `ADR <slug>`
and quoted identifiers name a decision; use a standalone acronym or plural
when discussing decisions generically. Local links are resolved from their
containing document and must point to the actual active or archived file.

Every active and archived decision carries `language-neutral` or `implementation-bound`
and a Go binding note for the Go migration (#536). Binding describes
the decision itself; a TypeScript path alone does not bind a policy to Node.
Accepted scope and shipped implementation are distinguished in Consequences.
