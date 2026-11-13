import { resetAccount } from './capacity-reset-store.js';
import { z } from 'zod';
import * as system from 'node:os';
import * as paths from 'node:path';
import { claudeUsage } from './capacity-claude.js';
import { quotaToken, readQuotaJson, readQuotaUsage } from './capacity-io.js';
import { postClaudeReset } from './claude-reset-io.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

const credentialSchema = z.object({ claudeAiOauth: z.object({ accessToken: quotaToken, expiresAt: z.number().finite() }) });
const organisationSchema = z.object({ oauthAccount: z.object({ organizationUuid: z.uuid() }) });
const grantSchema = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,40}$/), resets_left: z.number().int().nonnegative(),
  usable_now: z.boolean(), paused: z.boolean(), clears: z.array(z.string()).max(16),
  starts_at: z.iso.datetime({ offset: true }).nullish(), ends_at: z.iso.datetime({ offset: true }).nullish() });
const usageSchema = z.object({ cedar_ember: z.object({ eligible: z.boolean(), grants: z.array(grantSchema).max(128), next_grant_id: z.string().nullable().optional() }) });
const responseSchema = z.strictObject({ result: z.enum(['reset', 'already_used', 'not_limited', 'cooldown', 'ineligible', 'unavailable']),
  reason: z.enum(['config_off', 'tier', 'seat', 'mobile', 'surface', 'cli_version', 'no_grant', 'tenure', 'other_experiment', 'unavailable', 'unknown', 'paused', 'expired', 'unknown_grant', 'not_next_grant', 'grant_id_required', 'not_limited', 'already_used', 'cooldown', 'stamp_indeterminate', 'reset_unconfirmed']).nullable().optional(), resets_left: z.number().int().nonnegative().nullable().optional(),
  cleared: z.array(z.enum(['five_hour', 'seven_day', 'seven_day_overage_included', 'seven_day_opus', 'seven_day_sonnet', 'seven_day_cowork', 'seven_day_omelette', 'seven_day_oauth_apps'])).max(8).optional(),
  weekly_resets_at: z.iso.datetime({ offset: true }).nullable().optional(), cooldown_until: z.iso.datetime({ offset: true }).nullable().optional() });

/** Consumption reads its own fresh grants; #330 owns ordinary observations and backoff. */
export async function readClaudeReset() {
  const configured = process.env.CLAUDE_CONFIG_DIR;
  const directory = configured && paths.isAbsolute(configured) ? configured : paths.join(system.homedir(), '.claude');
  const credentialPath = paths.join(directory, '.credentials.json');
  const accountPath = configured && paths.isAbsolute(configured) ? paths.join(configured, '.claude.json') : paths.join(system.homedir(), '.claude.json');
  const credential = credentialSchema.parse(readQuotaJson(credentialPath)).claudeAiOauth;
  if (credential.expiresAt <= Date.now() + 30000) throw new VerbRefusal('Claude reset credentials unavailable');
  const organisation = organisationSchema.parse(readQuotaJson(accountPath)).oauthAccount.organizationUuid;
  const raw = await readQuotaUsage('claude', credential.accessToken, true);
  const status = usageSchema.parse(raw).cedar_ember;
  const grants = status.grants.filter(grant => !grant.paused && grant.resets_left > 0 && activeGrant(grant));
  const quota = { ...claudeUsage(raw), resets: { available_count: grants.reduce((count, grant) => count + grant.resets_left, 0), expires_at: [] } };
  const grant = grants.find(grant => grant.id === status.next_grant_id && grant.usable_now);
  return { identity: organisation, binding: resetAccount('claude', credential.accessToken), quota,
    selectGrant: (window: string) => status.eligible && grant?.clears.includes(window.startsWith('claude/10080/') ? 'seven_day' : 'five_hour') ? grant.id : null,
    consume: async (id: string, savedGrant: string) => {
    const grantId = grantSchema.shape.id.parse(savedGrant);
    z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).parse(id);
    const current = credentialSchema.parse(readQuotaJson(credentialPath)).claudeAiOauth;
    const currentOrg = organisationSchema.parse(readQuotaJson(accountPath)).oauthAccount.organizationUuid;
    if (current.accessToken !== credential.accessToken || currentOrg !== organisation) throw new VerbRefusal('Claude reset credential changed; apply fallback');
    const result = responseSchema.safeParse(await postClaudeReset(credential.accessToken, organisation, grantId, id));
    if (!result.success) throw new VerbRefusal('Claude reset response unknown; apply fallback');
    const consumed = grants.find(item => item.id === grantId);
    return { outcome: result.data.result === 'reset' ? 'reset' as const : result.data.result === 'already_used' ? 'alreadyRedeemed' as const : 'nothingToReset' as const,
      remaining: result.data.resets_left == null || !consumed ? null : quota.resets.available_count - consumed.resets_left + result.data.resets_left };
  } };
}

function activeGrant(grant: z.infer<typeof grantSchema>) {
  return (grant.starts_at == null || Date.parse(grant.starts_at) <= Date.now()) && (grant.ends_at == null || Date.parse(grant.ends_at) > Date.now());
}
