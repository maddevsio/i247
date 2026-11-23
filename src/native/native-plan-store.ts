import { prettyJson } from '../output/json.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { digest } from '../publication/github-requirements.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const savedManifestSchema = z.object({ manifest: z.unknown(), digest: z.string() });

/** Immutable, schema-validated intent is persisted before any native mutation. */
export function saveNativePlan<T extends z.ZodType>(path: string, manifest: z.input<T>, schema: T) {
  const normalized = schema.parse(manifest);
  mkdirSync(dirname(path), { recursive: true });
  const expected = digest(normalized);
  try { writeFileSync(path, prettyJson({ manifest: normalized, digest: expected }) + '\n', { flag: 'wx', mode: 0o600, flush: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    loadNativePlan(path, expected, schema);
  }
  return expected;
}

export function loadNativePlan<T extends z.ZodType>(path: string, expectedDigest: string, schema: T) {
  const plan = savedManifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const manifest = schema.parse(plan.manifest);
  if (plan.digest !== expectedDigest || digest(manifest) !== expectedDigest) throw new VerbRefusal('Native plan digest mismatch; use the approved dry-run digest');
  return manifest;
}
