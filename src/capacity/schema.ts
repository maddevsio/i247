import { z } from 'zod';

export const quotaWindowDurationLimitMinutes = 5_259_600;
export const quotaUsedPercentLimit = 1_000;
export const quotaResetExpiryLimit = 128;
export const quotaPoolLimit = 32;
export const quotaWindowLimit = 8;
const percentMaximum = 100;
const snapshotVersionWithRecovery = 2;
const product = z.enum(['codex', 'claude', 'opencode', 'kimi']);
const productLimit = product.options.length;
const adeProduct = z.enum([...product.options, 'cursor', 'antigravity']);

const timestamp = z.iso.datetime();
const status = z.enum(['available', 'unknown', 'unavailable']);
const source = z.enum(['codex.app_server.account_rate_limits_read', 'claude.oauth_usage', 'opencode.zen_go_usage', 'kimi.code_usages', 'kimi.code_usages_api_key', 'kimi.api_key_env', 'kimi.credential_store', 'orca.account_list', 't3.provider_snapshot']);
const reason = z.enum(['account_disabled', 'timeout', 'output_limit', 'cli_not_found', 'not_logged_in', 'credentials_unavailable', 'token_expired', 'provider_unauthorized', 'provider_forbidden', 'provider_rate_limited', 'rate_limit_backoff', 'api_key_auth_no_subscription_quota', 'exec_failed', 'protocol_error', 'rpc_error', 'schema_mismatch', 'no_supported_on_demand_interface', 'ambiguous_account', 'account_unattributed', 'quota_unavailable_from_ade', 'quota_unavailable_for_account', 'provider_error', 'edge_blocked', 'credential_changed', 'network_error', 'invalid_response']);
const window = z.object({
  window_minutes: z.int().positive().max(quotaWindowDurationLimitMinutes).nullable(),
  used_percent: z.number().min(0).max(quotaUsedPercentLimit).nullable(),
  remaining_percent: z.number().min(0).max(percentMaximum).nullable(),
  resets_at: timestamp.nullable(),
  state: z.enum(['open', 'exhausted', 'expired_window']),
});
const adeWindow = window.extend({ label: z.string().optional(), group: z.string().optional(), model_ids: z.array(z.string()).optional(), provider_ids: z.array(z.string()).optional() });
const quota = z.object({
  status,
  reason: z.unknown().transform(value => reason.safeParse(value).success ? value as z.infer<typeof reason> : null),
  source: z.unknown().transform(value => source.safeParse(value).success ? value as z.infer<typeof source> : null),
  observed_at: timestamp.nullable(),
  ordinary_usage_allowed: z.boolean().nullable(),
  freshness: z.enum(['live', 'cache_fresh', 'last_known']).nullable().optional(),
  resets: z.object({ available_count: z.int().nonnegative().nullable(), expires_at: z.array(timestamp).max(quotaResetExpiryLimit) }).nullable().optional(),
  pools: z.array(z.object({ windows: z.array(window).max(quotaWindowLimit), credits: z.object({ has_credits: z.boolean().nullable(), unlimited: z.boolean().nullable(), balance: z.number().nonnegative().nullable().optional() }).nullable().optional() })).max(quotaPoolLimit),
});

/** Strip identities, account/catalog metadata, labels and arbitrary source/error strings. */
export const externalCapacitySchema = z.object({
  schema_version: z.union([z.literal(1), z.literal(snapshotVersionWithRecovery)]), kind: z.literal('agent_capacity_snapshot'), advisory: z.literal(true),
  generated_at: timestamp,
  local_cli: z.array(z.object({ product, quota })).min(1).max(productLimit)
    .refine(entries => new Set(entries.map(entry => entry.product)).size === entries.length, 'Duplicate capacity products'),
});

export const capacityResultSchema = z.object({
  ade: z.enum(['orca', 't3']).optional(),
  source_selection: z.enum(['auto', 'explicit']).optional(),
  refresh: z.array(z.object({ product: adeProduct, account: z.string().nullable(), advanced: z.boolean() })).optional(),
  refresh_command: z.string().optional(),
  caller_session: z.string().optional(),
  githubGraphql: z.object({ reserve: z.number().optional(), status: z.enum(['low', 'available']).optional(), remaining: z.number(), limit: z.number(), resets_at: timestamp }).nullable().optional(),
  github: z.object({ reserve: z.number().optional(), status: z.enum(['low', 'available']).optional(), remaining: z.number(), limit: z.number(), resets_at: timestamp }).nullable().optional(),
  source: z.enum(['builtin', 'command', 'ade']),
  status: z.enum(['available', 'unknown']),
  reason: z.enum(['unconnected', 'timeout', 'output_limit', 'command_failed', 'malformed', 'stale', 'ambiguous']).nullable(),
  observed_at: timestamp.nullable(),
  freshness: z.enum(['fresh', 'stale', 'unknown']),
  cached: z.boolean(),
  products: z.array(z.object({
    product: adeProduct,
    account_status: z.enum(['authenticated', 'unauthenticated', 'unknown']).optional(),
    catalog: z.object({ models: z.array(z.string()), complete: z.boolean() }).optional(),
    scope: z.object({ host: z.string(), account: z.string().nullable(), label: z.string().optional(), selected_for_launch: z.boolean().optional() }).optional(),
    quota: quota.extend({ pools: z.array(quota.shape.pools.element.extend({ windows: z.array(adeWindow).max(quotaWindowLimit) })).max(quotaPoolLimit), freshness: z.enum(['live', 'cache_fresh', 'last_known']).nullable(), age_seconds: z.number().nullable() }),
  })),
});
export type CapacitySnapshot = z.infer<typeof capacityResultSchema>;
