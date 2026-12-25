import { storagePath } from '../platform/storage-path.js';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { withIssueWriter } from '../publication/issue-writer.js';
import { throttleReasonsSchema, type ThrottleReason } from '../config/throttle-schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const record = z.object({ digest: z.string(), reasons: throttleReasonsSchema });

export function throttleStorePath(projectKey: string) {
  const cache = process.env.XDG_CACHE_HOME;
  const directory = join(storagePath(cache && isAbsolute(cache) ? cache : join(homedir(), '.cache')), 'throttling');
  const key = createHash('sha256').update(projectKey).digest('hex');
  return join(directory, key + '.json');
}

/** A project key, independent of checkout paths, serializes cooperating admissions on this host. */
export function withThrottleStore<T>(projectKey: string, operation: (path: string) => T): T {
  const path = throttleStorePath(projectKey);
  return withIssueWriter('throttle/' + projectKey, 0, () => {
    try { fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); }
    catch { throw new VerbRefusal('Throttle state directory unavailable; reconcile cache permissions'); }
    return operation(path);
  });
}

export function readThrottleState(path: string, digest: string): ThrottleReason[] {
  try {
    const state = record.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
    return state.digest === digest ? state.reasons : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new VerbRefusal('Throttle state invalid or unreadable; reconcile before new admission');
  }
}

export function saveThrottleState(path: string, digest: string, reasons: ThrottleReason[]): void {
  writeThrottleRecord(path, { digest, reasons });
}

export function writeThrottleRecord(path: string, record: unknown): void {
  const temporary = path + '.' + randomUUID();
  try {
    fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temporary, path);
  } catch { throw new VerbRefusal('Throttle state persistence failed; no new admission permitted'); }
  finally { fs.rmSync(temporary, { force: true }); }
}
