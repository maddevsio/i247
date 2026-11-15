import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';

type Project = FactoryConfig['projects'][string];
const marker = z.object({ pr: z.number().int().positive(), head: z.string().regex(/^[a-f0-9]{40}$/), startedAt: z.number().finite() });

/** Only delivery owns these invocation markers; CI dispatch receipts are not delivery evidence. */
export async function withDeliveryMarker<T>(project: Project, pr: number, head: string, action: () => Promise<T>) {
  const directory = resolve(project.root, project.deliveryQueue.stateDirectory);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${pr}-${randomUUID()}.delivering`);
  writeFileSync(file, JSON.stringify({ pr, head, startedAt: Date.now() }), { mode: 0o600 });
  try { return await action(); } finally { rmSync(file, { force: true }); }
}

/** A batch shares the same marker lifecycle for each exact member head. */
export function withDeliveryMarkers<T>(project: Project, members: { pr: number; head: string }[], action: () => Promise<T>) {
  const marked = members.reduceRight<() => Promise<T>>((next, member) =>
    () => withDeliveryMarker(project, member.pr, member.head, next), action);
  return marked();
}

/** A crashed invocation stops hiding work after the existing CI wait budget. */
export function localDeliveries(project: Project) {
  const directory = resolve(project.root, project.deliveryQueue.stateDirectory);
  let names: string[];
  try { names = readdirSync(directory); } catch { return []; }
  return names.filter(name => name.endsWith('.delivering')).flatMap(name => {
    try {
      const parsed = marker.safeParse(JSON.parse(readFileSync(join(directory, name), 'utf8')));
      if (!parsed.success) return [];
      const age = Date.now() - parsed.data.startedAt;
      return age >= 0 && age <= project.deliveryQueue.ciWaitTimeoutMs ? [parsed.data] : [];
    } catch { return []; }
  });
}
