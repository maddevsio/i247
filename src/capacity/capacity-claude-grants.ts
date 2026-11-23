import { z } from 'zod';

const resetWindowsPerGrant = 16;
const maximumGrantCount = 128;

const grant = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,40}$/), resets_left: z.int().nonnegative(),
  usable_now: z.boolean(), paused: z.boolean(), clears: z.array(z.string()).max(resetWindowsPerGrant),
  starts_at: z.iso.datetime({ offset: true }).nullish(), ends_at: z.iso.datetime({ offset: true }).nullish() });
const usage = z.object({ cedar_ember: z.object({ eligible: z.boolean(), grants: z.array(grant).max(maximumGrantCount), next_grant_id: z.string().nullable().optional() }) });

/** Validate the official CLI's undocumented bank; missing/malformed banks stay unknown. */
export function claudeGrants(raw: unknown) {
  const parsed = usage.safeParse(raw);
  if (!parsed.success) return null;
  const status = parsed.data.cedar_ember;
  return { ...status, grants: status.grants.filter(item => !item.paused && item.resets_left > 0
    && (item.starts_at == null || Date.parse(item.starts_at) <= Date.now())
    && (item.ends_at == null || Date.parse(item.ends_at) > Date.now())) };
}
