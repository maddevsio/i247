import { z } from 'zod';

export const handoverRecordSchema = z.object({
  role: z.string().trim().min(1), session: z.string().trim().min(1),
  recordedAt: z.iso.datetime(), text: z.string().trim().min(1),
});
export type HandoverRecord = z.infer<typeof handoverRecordSchema>;
export interface HandoverDriver {
  read(): HandoverRecord[];
  append(record: HandoverRecord): void;
}

/** Storage order decides the latest entry; an outgoing agent may record repeatedly. */
export function latestHandovers(driver: HandoverDriver): HandoverRecord[] {
  const latest = new Map<string, HandoverRecord>();
  for (const record of driver.read()) latest.set(record.role, record);
  return [...latest.values()];
}

export function recordHandover(driver: HandoverDriver, role: string, session: string, text: string) {
  const record = handoverRecordSchema.parse({ role, session, text, recordedAt: new Date().toISOString() });
  driver.append(record);
  return { kind: 'handover-record', record, next: 'Successor: read briefing, then i247 handover read with your own role and session.' };
}
