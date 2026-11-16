import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { applicationStateSchema, type ApplicationState } from './config-application.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** One selected configuration's current evidence; no action or candidate history. */
export function applicationStore(root: string, configPath: string, project: string) {
  const key = createHash('sha256').update(JSON.stringify([resolve(configPath), project])).digest('hex');
  const directory = join(root, '.state', 'config-application');
  const path = join(directory, `${key}.json`);
  const lock = `${path}.lock`;
  const read = (): ApplicationState | undefined => {
    if (!existsSync(path)) return undefined;
    try { return applicationStateSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
    catch { throw new VerbRefusal('Configuration application state unavailable; inspect the selected project .state/config-application and retry'); }
  };
  return {
    read,
    update<T>(operation: (state: ApplicationState | undefined, save: (state: ApplicationState) => void) => T): T {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      try { mkdirSync(lock); }
      catch { throw new VerbRefusal('Configuration application overlap; retry config apply after the current writer finishes'); }
      const temporary = `${path}.${randomUUID()}.tmp`;
      const save = (state: ApplicationState) => {
        writeFileSync(temporary, JSON.stringify(state) + '\n', { mode: 0o600, flag: 'wx' });
        renameSync(temporary, path);
      };
      try { return operation(read(), save); }
      finally { rmSync(temporary, { force: true }); rmSync(lock, { recursive: true }); }
    },
  };
}
