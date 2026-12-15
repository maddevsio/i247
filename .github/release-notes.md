Source SHA: [`{{source_short_sha}}`]({{source_commit_url}})
Integration SHA: [`{{integration_short_sha}}`]({{integration_commit_url}})

## Changes

{{#changes}}
- {{pr_title}} ([PR #{{pr_number}}]({{pr_url}}){{#issues}}, [issue #{{number}}]({{url}}){{/issues}}, [`{{merge_short_sha}}`]({{merge_commit_url}}))
{{/changes}}

{{#has_migration_entries}}
## Incompatible changes and migration

{{#migration_entries}}
- {{text}}
{{/migration_entries}}
{{/has_migration_entries}}

{{#has_contributors}}
Thanks to {{contributor_mentions}} for contributing to this release!
{{/has_contributors}}
