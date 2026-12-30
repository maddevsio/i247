import { z } from 'zod';
import { compareField, compareSettings, encodeSettings, type Evidence } from '../profile.js';
import type { FactoryConfig } from '../../config/config.js';

const optionList = z.array(z.unknown());
const option = z.object({ id: z.string().min(1), value: z.unknown() });
const instance = z.string().min(1);

/** The schedule projection proves an exact instance, with no alias inventory or quota claims. */
export function scheduleProfile(profile: FactoryConfig['profiles'][string], observed: { model?: string; instanceId?: unknown; options?: unknown }): Evidence[] {
  const source = 'T3 bound thread model selection';
  const selection = { selector: profile.provider, model: profile.model, effort: profile.effort, options: profile.options };
  const expected = encodeSettings(selection, { effort: { id: 'reasoningEffort' }, rawOptions: true }, 'T3 schedule mapping');
  const settings = optionList.safeParse(observed.options).data?.flatMap(row => {
    const parsed = option.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  return [
    compareField('instanceId', selection.selector, instance.safeParse(observed.instanceId).data, source),
    compareField('model', selection.model, observed.model, source),
    ...compareSettings(expected, settings, source),
  ];
}
