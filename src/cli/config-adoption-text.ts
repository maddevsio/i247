import type { adoptionReport } from '../config/state/config-adoption.js';

type Adoption = ReturnType<typeof adoptionReport>;

export function renderConfigAdoption(report: Adoption) {
  return [
    `Config status: installation state ${report.stateStatus}`,
    `Desired revision: ${report.desired}`,
    ...report.consumers.map(row => `  ${row.consumer}: ${row.status} · ${row.adoption}`),
    ...renderSessionTransitions(report.sessionTransitions),
    report.hint,
  ];
}

export function renderSessionTransitions(rows: Adoption['sessionTransitions']) {
  return rows.map(row => `  ${row.key} (${row.threadId}): ${row.action} · ${row.reason}`);
}
