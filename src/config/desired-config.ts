import { knownConfigPath } from './config-reference.js';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parseDocument } from 'yaml';
import { parseConfig } from './config.js';
import { dirname, resolve } from 'node:path';
import { acquireLock } from '../platform/node-lock.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Set edits desired YAML; running invocations keep their captured configuration. */
export function writeDesired(path: string, key: string, value: unknown, unset: boolean) {
  if (!knownConfigPath(key)) throw new VerbRefusal('Unknown desired configuration path; inspect config reference');
  const parts = key.split('.');
  if (!parts.length || parts.some(part => !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(part))) throw new VerbRefusal('Invalid desired configuration path');
  if (['id', 'root'].includes(parts[0]) || ['state', 'state.directory'].includes(key)) throw new VerbRefusal('Identity/root/state changes require explicit stopped installation migration');
  const release = acquireLock(`${resolve(path)}.lock`);
  if (!release) throw new VerbRefusal('Desired configuration writer active; retry after its owner finishes');
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const doc = parseDocument(readFileSync(path, 'utf8'));
    const before = String(doc);
    if (doc.has('projects')) throw new VerbRefusal('Migrate legacy configuration to single-project form before editing desired values');
    if (unset) doc.deleteIn(parts); else doc.setIn(parts, value);
    parseConfig(doc.toJS(), dirname(resolve(path)));
    if (String(doc) === before) return;
    writeFileSync(temporary, String(doc), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); release(); }
}
