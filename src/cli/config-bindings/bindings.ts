import type { CliContext } from '../input.js';
import { readConfigForCheck } from '../config-check.js';
import type { FactoryConfig } from '../../config/config.js';
import { githubBindings } from './github-bindings.js';
import { labelProvisioning } from './label-provisioning.js';
import { validateCapacityOptions, type QuotaSelectors } from '../../capacity/source-selection.js';
import { quotaDetails } from '../../capacity/snapshot-display.js';
import type { CapacitySnapshot } from '../../capacity/schema.js';
import { quotaSourceLines } from '../../capacity/source-display.js';
import { profileBindings } from './profile-bindings.js';

export type Binding = {
  kind: 'branch' | 'label' | 'priority' | 'profile' | 'quota';
  path: string;
  value: string;
  status: 'confirmed' | 'missing' | 'incompatible' | 'unknown';
  reason: string;
  resolvedBranch?: string;
  source?: string;
  suggestedBase?: { branch: string; sha: string };
  options?: string[];
  remainingPercent?: number;
  observedAt?: string;
  ageSeconds?: number;
  detail?: string;
  provider?: string;
  model?: string;
  account?: string;
  accountStatus?: 'authenticated' | 'unauthenticated' | 'unknown';
  throttling?: string;
  quota?: CapacitySnapshot['products'][number]['quota'];
  catalogStatus?: 'confirmed' | 'missing' | 'unknown';
  required?: false;
  ownerApproval?: 'approved' | 'changed' | 'pending' | 'unrecorded';
};

const invalidBindings = 2;
const unconfirmedBindings = 3;

/** The same read-only entry point accepts an already validated draft. */
async function checkBindings(config: FactoryConfig, options: QuotaSelectors) {
  const profiles = await profileBindings(config, options);
  const bindings = [...githubBindings(config), ...profiles.bindings];
  const required = bindings.filter(row => row.kind !== 'quota' && row.required !== false && row.status !== 'confirmed');
  const exitCode = bindingExitCode(required);
  const problems = required.map(row => ({
    path: row.path,
    problem: row.detail ?? `${row.value}: ${row.reason}`,
    expected: `A confirmed ${row.kind} binding`,
    example: row.options ?? row.value,
  }));
  return { valid: exitCode === 0, problems, bindings, ...profiles.observation, exitCode };
}

function bindingExitCode(required: Binding[]) {
  if (required.some(row => row.status !== 'unknown')) return invalidBindings;
  return required.length > 0 ? unconfirmedBindings : 0;
}

export async function reportBindings(path: string, output: CliContext['output'], options: QuotaSelectors) {
  validateCapacityOptions(options);
  const config = readConfigForCheck(path, output);
  if (!config) return;
  const { exitCode, ...report } = await checkBindings(config, options);
  const provisioning = labelProvisioning(config, path, report.bindings);
  output({ ...report, ...provisioning?.json }, () => [
    `Config bindings: ${path}`,
    ...quotaSourceLines(report),
    ...renderBindings(report.bindings),
    ...(report.refresh_command ? [`Refresh: ${report.refresh_command}`] : []),
    ...(provisioning?.lines ?? []),
  ].join('\n') + '\n');
  if (exitCode !== 0) process.exitCode = exitCode;
}

function renderBindings(bindings: Binding[]): string[] {
  const confirmed = { label: 0, priority: 0 };
  const lines: string[] = [];
  for (const [index, row] of bindings.entries()) {
    if (row.status === 'confirmed' && (row.kind === 'label' || row.kind === 'priority')) {
      confirmed[row.kind]++;
    } else if (row.kind === 'quota') {
      // Profile observations emit quota immediately after the matching profile.
      const profile = bindings[index - 1];
      lines.push(renderQuota(row, profile.reason));
      if (profile.throttling) lines.push(`  Throttling: ${profile.throttling}`);
    } else {
      lines.push(renderBinding(row));
    }
  }
  if (confirmed.priority) lines.push(`Priority options confirmed: ${confirmed.priority}`);
  if (confirmed.label) lines.push(`Labels confirmed: ${confirmed.label}`);
  return lines;
}

function renderBinding(row: Binding): string {
  const { path, value, status, reason } = row;
  let selection = value;
  if (row.kind === 'branch') selection = `${row.resolvedBranch ?? value}, ${row.source}`;
  if (row.source === 'built-in') selection = `${value}, built-in`;
  const summary = `${path} (${selection}): ${status} · ${reason}`;
  const detail = [bindingDetail(row), row.ownerApproval && `OWNER profile approval: ${row.ownerApproval}.`].filter(Boolean).join(' ');
  return detail ? `${summary}\n  ${detail}` : summary;
}

function bindingDetail(row: Binding): string | undefined {
  if (row.suggestedBase) {
    return `Create from ${row.suggestedBase.branch} at ${row.suggestedBase.sha}.`;
  }
  if (row.kind === 'profile') {
    if (row.detail) return row.detail;
    if (row.accountStatus) {
      const account = row.account ?? row.provider;
      const availability = { authenticated: 'signed in', unauthenticated: 'inaccessible', unknown: 'launch account unverified' }[row.accountStatus];
      const model = { confirmed: 'found in ADE catalog', missing: 'missing from ADE catalog',
        unknown: 'catalog unavailable or incomplete' }[row.catalogStatus ?? 'unknown'];
      return `Account: ${account} · ${availability}\n  Model: ${row.model} · ${model}`;
    }
    return `Provider: ${row.provider}. Model: ${row.model}. Model catalog: ${row.catalogStatus}.`;
  }
  if (row.options) return `Available options: ${row.options.join(', ')}`;
  return undefined;
}

function renderQuota(row: Binding, profileReason: string): string {
  if (row.quota) return `  Quota: ${quotaDetails(row.quota)}`;
  const evidence = [row.source, row.observedAt, row.ageSeconds === undefined ? undefined : `${row.ageSeconds}s old`].filter(Boolean).join(' · ');
  if (row.remainingPercent !== undefined) return `  Quota: ${row.remainingPercent}% remaining.${evidence ? ' ' + evidence : ''}`;
  const reason = row.detail ?? row.reason;
  return reason === profileReason ? '  Quota unknown.' : `  Quota unknown: ${reason}.`;
}
