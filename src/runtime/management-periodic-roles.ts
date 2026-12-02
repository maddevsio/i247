import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';
import { loadConfig } from '../config/file.js';
import { millisecondsPerSecond, millisecondsPerMinute, millisecondsPerHour, millisecondsPerDay } from '../model/time-units.js';
import { managementKey, managementStopped, readManagement, recordedManagementRun, updateManagement } from './management-state.js';

const durationUnits = { s: millisecondsPerSecond, m: millisecondsPerMinute, h: millisecondsPerHour, d: millisecondsPerDay };

export function periodicIntervalMs(interval: string): number {
  return Number(interval.slice(0, -1)) * durationUnits[interval.at(-1) as keyof typeof durationUnits];
}

function periodicSettings(config: FactoryConfig) {
  const management = config.workflow?.management;
  if (management) return Object.entries(management.schedules).map(([id, settings]) => ({
    key: `schedule-${id}`, role: settings.run, interval: settings.every,
    prompt: settings.prompt, reportTo: settings.reportTo, session: settings.session,
  }));
  return Object.entries(config.t3?.management?.periodicRoles ?? {}).map(([role, settings]) => ({
    role, ...settings, key: role, session: undefined,
  }));
}

export function managementPeriodicRoles(path: string) {
  const config = loadConfig(path);
  return periodicSettings(config).map(({ role, key, session, ...settings }) => {
    const profile = config.profiles[config.roles[role].profile];
    return {
      ...(session ? { key, session } : {}),
      role, waitMs: periodicIntervalMs(settings.interval), prompt: settings.prompt ?? '',
      permissions: config.roles[role].permissions, reportTo: settings.reportTo ?? null,
      model: { instanceId: profile.provider, model: profile.model },
    };
  });
}

export function periodicManagementRunning(path: string, run: string) {
  const config = loadConfig(path);
  return readManagement(config, path, database =>
    !managementStopped(database) && recordedManagementRun(database, managementKey(path)) === run) === true;
}

type PeriodicClaim = {
  kind: 'stopped' | 'wait' | 'start' | 'report'; waitMs: number; report: string; reportId: string;
};

const instruction = (kind: PeriodicClaim['kind'], waitMs = 0, report = '', reportId = ''): PeriodicClaim =>
  ({ kind, waitMs, report, reportId });

export function claimPeriodicRole(path: string, run: string, role: string, step: string, expectedRecipient?: string | null) {
  const config = loadConfig(path);
  const key = managementKey(path);
  const schedules = periodicSettings(config);
  const settings = schedules.find(settings => settings.key === role);
  if (!settings) return instruction('stopped');
  const interval = periodicIntervalMs(settings.interval);
  const reportTo = settings.reportTo ?? null;
  const claim = `${run}/${step}`;
  return updateManagement(config, key, database => {
    if (managementStopped(database) || recordedManagementRun(database, key) !== run) return instruction('stopped');
    if (expectedRecipient !== undefined && expectedRecipient !== reportTo) return instruction('wait', interval);
    const now = Date.now();
    database.prepare('INSERT OR IGNORE INTO workflow_periodic_role (role, due) VALUES (?, ?)').run(role, now + interval);
    const row = database.prepare('SELECT * FROM workflow_periodic_role WHERE role = ?').get(role)!;
    if (row.report && ['pending', 'retry', 'sending'].includes(String(row.delivery))) {
      if (!reportTo) return instruction('wait', interval);
      if (row.report_to !== reportTo) {
        database.prepare("UPDATE workflow_periodic_role SET report_to = ?, delivery = 'pending', delivery_claim = NULL WHERE role = ?").run(reportTo, role);
        row.delivery = 'pending';
        row.delivery_claim = null;
      }
      return claimPeriodicDelivery(database, row, { role, run, claim, now, interval });
    }
    if (row.claim === claim) return instruction('start');
    if (Number(row.due) > now) return instruction('wait', Number(row.due) - now);
    if (settings.session && runningRolePass(database, schedules, settings.role, run)) return instruction('wait', millisecondsPerSecond);
    database.prepare('UPDATE workflow_periodic_role SET due = ?, claim = ?, report = NULL, report_to = NULL, delivery = NULL, delivery_claim = NULL WHERE role = ?')
      .run(now + interval, claim, role);
    return instruction('start');
  });
}

function runningRolePass(database: DatabaseSync, schedules: ReturnType<typeof periodicSettings>, role: string, run: string) {
  const keys = schedules.filter(schedule => schedule.role === role).map(schedule => schedule.key);
  const active = database.prepare('SELECT claim FROM workflow_periodic_role WHERE role = ? AND report IS NULL');
  return keys.some(key => {
    const claim = String(active.get(key)?.claim);
    return claim.slice(0, claim.lastIndexOf('/')) === run;
  });
}

function claimPeriodicDelivery(database: DatabaseSync, row: Record<string, SQLOutputValue>,
  { role, run, claim, now, interval }: { role: string; run: string; claim: string; now: number; interval: number }) {
  const previous = String(row.delivery_claim);
  const sameAttempt = row.delivery === 'sending' && previous === claim;
  if (row.delivery === 'sending' && !sameAttempt && previous.slice(0, previous.lastIndexOf('/')) === run) {
    return instruction('wait', interval);
  }
  if (!sameAttempt && row.delivery !== 'pending' && Number(row.due) > now) {
    return instruction('wait', Number(row.due) - now);
  }
  if (!sameAttempt) {
    database.prepare("UPDATE workflow_periodic_role SET delivery = 'sending', delivery_claim = ?, due = ? WHERE role = ?").run(claim, now + interval, role);
  }
  return instruction('report', 0, String(row.report), String(row.claim));
}

export function savePeriodicReport(path: string, role: string, claim: string, report: string, reportTo: string | null) {
  const config = loadConfig(path);
  return updateManagement(config, managementKey(path), database => {
    database.prepare("UPDATE workflow_periodic_role SET report = ?, report_to = ?, delivery = ? WHERE role = ? AND claim = ? AND report IS NULL")
      .run(report, reportTo, reportTo ? 'pending' : null, role, claim);
  });
}

export function finishPeriodicReport(path: string, role: string, claim: string, delivered: boolean) {
  const config = loadConfig(path);
  const key = managementKey(path);
  return updateManagement(config, key, database => {
    if (recordedManagementRun(database, key) !== claim.slice(0, claim.lastIndexOf('/'))) return;
    database.prepare("UPDATE workflow_periodic_role SET delivery = ? WHERE role = ? AND delivery_claim = ? AND delivery = 'sending'")
      .run(delivered ? 'delivered' : 'retry', role, claim);
  });
}
