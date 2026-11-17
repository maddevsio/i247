import { z } from 'zod';

import { handoverRecordSchema } from '../config/state/state-schema.js';
export { handoverRecordSchema } from '../config/state/state-schema.js';
export type HandoverRecord = z.infer<typeof handoverRecordSchema>;
export interface HandoverDriver {
  read(): HandoverRecord[];
  append(record: HandoverRecord): void;
}

/** Storage order decides the latest entry; an outgoing agent may record repeatedly. */
export function latestHandovers(driver: Pick<HandoverDriver, 'read'>): HandoverRecord[] {
  const latest = new Map<string, HandoverRecord>();
  for (const record of driver.read()) latest.set(JSON.stringify([record.role, record.session]), record);
  return [...latest.values()];
}

export function recordHandover(driver: HandoverDriver, role: string, session: string, text: string) {
  const record = handoverRecordSchema.parse({ role, session, text, recordedAt: new Date().toISOString() });
  driver.append(record);
  return { kind: 'handover-record', record, next: 'Successor: read briefing, then i247 handover read with your own role and session.' };
}
