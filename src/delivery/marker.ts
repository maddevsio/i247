import { queueStatePath, requireIgnoredStateDirectory } from '../config/local-ignore.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';

type Project = FactoryConfig;
const marker = z.object({ pr: githubNumberSchema, head: commitShaSchema, startedAt: z.number() });

/** Only delivery owns these invocation markers; CI dispatch receipts are not delivery evidence. */
export async function withDeliveryMarker<T>(project: Project, pr: number, head: string, action: () => Promise<T>) {
  const directory = queueStatePath(project.root, project.delivery.queue);
  requireIgnoredStateDirectory(project.root, directory);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${pr}-${randomUUID()}.delivering`);
  writeFileSync(file, JSON.stringify({ pr, head, startedAt: Date.now() }), { mode: 0o600 });
  try { return await action(); } finally { rmSync(file, { force: true }); }
}

/** A crashed invocation stops hiding work after the existing CI wait budget. */
export function localDeliveries(project: Project) {
  const directory = queueStatePath(project.root, project.delivery.queue);
  let names: string[];
  try { names = readdirSync(directory); } catch { return []; }
  return names.filter(name => name.endsWith('.delivering')).flatMap(name => {
    try {
      const parsed = marker.safeParse(JSON.parse(readFileSync(join(directory, name), 'utf8')));
      if (!parsed.success) return [];
      const age = Date.now() - parsed.data.startedAt;
      return age >= 0 && age <= project.delivery.queue.ciWaitTimeoutMs ? [parsed.data] : [];
    } catch { return []; }
  });
}
