import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

const environmentName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
export const environmentReference = z.strictObject({ env: environmentName });
type ConfiguredValue = string | z.infer<typeof environmentReference>;

export function optionalConfiguredValue(value?: ConfiguredValue): string | undefined {
  return typeof value === 'string' ? value : value && process.env[value.env]?.trim() || undefined;
}

export function configuredValue(value: ConfiguredValue, field: string, valid?: RegExp): string {
  const selected = optionalConfiguredValue(value);
  if (!selected || (valid && !valid.test(selected))) {
    const hint = typeof value === 'string' ? 'a valid literal value' : `a valid value in environment variable ${value.env}`;
    throw new VerbRefusal(`Configure ${field} with ${hint}.`);
  }
  return selected;
}
