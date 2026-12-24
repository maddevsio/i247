import type { CliContext } from '../input.js';
import { readConfigForCheck } from '../config-check.js';
import type { FactoryConfig } from '../../config/config.js';
import { githubBindings } from './github-bindings.js';
import { labelProvisioning } from './label-provisioning.js';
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
  catalogStatus?: 'confirmed' | 'missing' | 'unknown';
  required?: false;
  ownerApproval?: 'approved' | 'changed' | 'pending' | 'unrecorded';
};

const invalidBindings = 2;
const unconfirmedBindings = 3;

/** The same read-only entry point accepts an already validated draft. */
async function checkBindings(config: FactoryConfig) {
  const bindings = [...githubBindings(config), ...await profileBindings(config)];
  const required = bindings.filter(row => row.kind !== 'quota' && row.required !== false && row.status !== 'confirmed');
  const exitCode = bindingExitCode(required);
  const problems = required.map(row => ({
    path: row.path,
    problem: row.detail ?? `${row.value}: ${row.reason}`,
    expected: `A confirmed ${row.kind} binding`,
    example: row.options ?? row.value,
  }));
  return { valid: exitCode === 0, problems, bindings, exitCode };
}

function bindingExitCode(required: Binding[]) {
  if (required.some(row => row.status !== 'unknown')) return invalidBindings;
  return required.length > 0 ? unconfirmedBindings : 0;
}

export async function reportBindings(path: string, output: CliContext['output']) {
  const config = readConfigForCheck(path, output);
  if (!config) return;
  const { exitCode, ...report } = await checkBindings(config);
  const provisioning = labelProvisioning(config, path, report.bindings);
  output({ ...report, ...provisioning?.json }, () => [
    `Config bindings: ${path}`,
    ...renderBindings(report.bindings),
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
      lines.push(renderQuota(row, bindings[index - 1].reason));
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
    return `Provider: ${row.provider}. Model: ${row.model}. Model catalog: ${row.catalogStatus}.`;
  }
  if (row.options) return `Available options: ${row.options.join(', ')}`;
  return undefined;
}

function renderQuota(row: Binding, profileReason: string): string {
  const evidence = [row.source, row.observedAt, row.ageSeconds === undefined ? undefined : `${row.ageSeconds}s old`].filter(Boolean).join(' · ');
  if (row.remainingPercent !== undefined) return `  Quota: ${row.remainingPercent}% remaining.${evidence ? ' ' + evidence : ''}`;
  const reason = row.detail ?? row.reason;
  return reason === profileReason ? '  Quota unknown.' : `  Quota unknown: ${reason}.`;
}
