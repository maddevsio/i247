import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

const environmentName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
export const environmentReference = z.strictObject({ env: environmentName });
type ConfiguredValue = string | z.infer<typeof environmentReference>;

export function optionalConfiguredValue(value?: ConfiguredValue, configPath?: string | null): string | undefined {
  if (typeof value === 'string') return value;
  if (!value) return undefined;
  const supplied = process.env[value.env];
  if (supplied !== undefined) return supplied.trim() || undefined;
  if (!configPath) return undefined;
  try {
    const local = parseEnv(readFileSync(join(dirname(configPath), '.env'), 'utf8'));
    const selected = Object.hasOwn(local, value.env) ? local[value.env] : undefined;
    return selected?.trim() || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new VerbRefusal('Could not read the selected configuration’s .env file.');
    return undefined;
  }
}

export function configuredValue(value: ConfiguredValue, field: string, valid?: RegExp, configPath?: string | null): string {
  const selected = optionalConfiguredValue(value, configPath);
  if (!selected || (valid && !valid.test(selected))) {
    const hint = typeof value === 'string' ? 'a valid literal value' : `a valid value in environment variable ${value.env}`;
    throw new VerbRefusal(`Configure ${field} with ${hint}.`);
  }
  return selected;
}
