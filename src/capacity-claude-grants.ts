import { z } from 'zod';

const grant = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,40}$/), resets_left: z.number().int().nonnegative(),
  usable_now: z.boolean(), paused: z.boolean(), clears: z.array(z.string()).max(16),
  starts_at: z.iso.datetime({ offset: true }).nullish(), ends_at: z.iso.datetime({ offset: true }).nullish() });
const usage = z.object({ cedar_ember: z.object({ eligible: z.boolean(), grants: z.array(grant).max(128), next_grant_id: z.string().nullable().optional() }) });

/** Validate the official CLI's undocumented bank; missing/malformed banks stay unknown. */
export function claudeGrants(raw: unknown) {
  const parsed = usage.safeParse(raw);
  if (!parsed.success) return null;
  const status = parsed.data.cedar_ember;
  return { ...status, grants: status.grants.filter(item => !item.paused && item.resets_left > 0
    && (item.starts_at == null || Date.parse(item.starts_at) <= Date.now())
    && (item.ends_at == null || Date.parse(item.ends_at) > Date.now())) };
}
