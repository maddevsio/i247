# Policies as code

The current TypeScript v1 implementation lives in `src/policy/` and follows
[#671](https://github.com/maddevsio/i247/issues/671) and the owner's KISS guard on
[#610](https://github.com/maddevsio/i247/issues/610). The
[historical inventory](archive/policies-migration.md) records the original policy extraction.

Units are plain TypeScript objects: stable id/version, rule/sensor/check/context
kind, role/stage/verb applicability, typed parameters, briefing/turn delivery,
deterministic compact renderer, optional issue-closed expiry and concrete claim.
Selection is pure: callers supply config and known closed issues. Unknown expiry
keeps guidance visible. No selection grants authority or disables owning checks.

The registry owns five units: delivery batching, host-load launch advice, related
small-task bundling, urgent-only steer and dispatch-before-wait. Config-bound
parameters read effective owning fields; they have no independent policy default.
Host-load advice uses the configured thresholds; the existing sensor owns live
load collection and action-time observations.

Project overrides may disable guidance or set declared unbound parameters:

```yaml
policies:
  overrides:
    bundle-small-tasks:
      enabled: false
      params: {minBundle: 2, maxBundle: 5}
```

`i247 config check` rejects unknown ids/params, incorrect types and attempts to
override config-bound values. The same validation runs while loading configuration.
The consistency checker reports unit ids for same-scope required/forbidden
contradictions and invalid declared parameter order. There is no real exclusive
group in these five units, so v1 introduces no XOR machinery.

Briefing resolves startup units; verbs print matching turn notices on stderr.
Configured coordinator topology and supervision permission determine audiences.
Output is ordered by id and deduplicated by id/version. Existing authorization,
CI and publication predicates remain in their owning tools.

Later work needs a demonstrated consumer: plugins, additional delivery points,
human/channel rendering and budgeting. Shadowing, duplicate-claim and coverage
checks wait for a real conflict; no DSL, expressions, rule engine or LLM gate.
