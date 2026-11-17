import { VerbRefusal } from '../model/verb-refusal.js';

/** Compatibility import only: the runtime has one project, never a selector map. */
export function migrateLegacyConfig(input: unknown): unknown {
  if (!input || typeof input !== 'object' || !('projects' in input)) return input;
  const { projects, ...shared } = input as Record<string, unknown>;
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) throw new VerbRefusal('Legacy projects must contain exactly one project; split/select into separate configurations');
  const entries = Object.entries(projects);
  if (entries.length !== 1) throw new VerbRefusal('Legacy multi-project configuration refused; split/select each entry into its own config and installation state');
  const [id, settings] = entries[0];
  if (Object.hasOwn(shared, 'id') && shared.id !== id) throw new VerbRefusal('Legacy identity collision; resolve the explicit id and single legacy entry before migration');
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new VerbRefusal('Invalid legacy project settings');
  for (const key of Object.keys(settings)) {
    if (key !== 'policy' && Object.hasOwn(shared, key)) throw new VerbRefusal(`Legacy top-level collision: ${key}; resolve explicitly before migration`);
  }
  const project = settings as Record<string, unknown>;
  return { ...shared, ...project, id, policy: { ...shared.policy as object, ...project.policy as object } };
}
