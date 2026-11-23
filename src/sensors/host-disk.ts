import { percentScale } from '../model/percent.js';
import fs from 'node:fs';
import { z } from 'zod';

const bytes = z.int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
export const hostDiskSchema = z.object({
  path: z.string(), observedAt: z.iso.datetime(),
  availableBytes: bytes, totalBytes: bytes, availablePercent: z.number().min(0).max(percentScale).nullable(),
});

/** One filesystem stat, without walking files or inferring space reserved for other users. */
export function hostDisk(path: string) {
  const unknown = { path, observedAt: new Date().toISOString(), availableBytes: null, totalBytes: null, availablePercent: null };
  try {
    const { bsize, blocks, bavail } = fs.statfsSync(path);
    if (!(bsize > 0 && blocks > 0 && bavail >= 0 && bavail <= blocks)) return unknown;
    const measured = hostDiskSchema.safeParse({ ...unknown, availableBytes: bavail * bsize, totalBytes: blocks * bsize, availablePercent: percentScale * bavail / blocks });
    return measured.success ? measured.data : unknown;
  } catch { return unknown; }
}

export function hostDiskBrief(data: z.infer<typeof hostDiskSchema>) {
  return `disk ${data.path}: available ${data.availableBytes ?? 'unknown'} B / total ${data.totalBytes ?? 'unknown'} B (${data.availablePercent === null ? 'unknown' : data.availablePercent.toFixed(1)}% available) @ ${data.observedAt}`;
}
