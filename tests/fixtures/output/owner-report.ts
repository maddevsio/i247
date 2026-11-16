import { jsonFileFixture } from '../input/json-file.js';

export function ownerReportFixture() {
  const report = { day: '2026-11-13', tasks: [], board: { findings: [{ number: 99, rows: [{ state: 'fixing' }] }] } };
  return { ...jsonFileFixture(report), report };
}
