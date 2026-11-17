import { VerbRefusal } from '../model/verb-refusal.js';

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Compatibility import only: the runtime has one project, never a selector map. */
export function migrateLegacyConfig(input: unknown): unknown {
  if (!object(input) || !('projects' in input)) return input;
  const { projects, ...shared } = input as Record<string, unknown>;
  if (!object(projects)) throw new VerbRefusal('Legacy projects must contain exactly one project; split/select into separate configurations');
  const entries = Object.entries(projects);
  if (entries.length !== 1) throw new VerbRefusal('Legacy multi-project configuration refused; split/select each entry into its own config and installation state');
  const [id, settings] = entries[0];
  if (Object.hasOwn(shared, 'id') && shared.id !== id) throw new VerbRefusal('Legacy identity collision; resolve the explicit id and single legacy entry before migration');
  if (!object(settings)) throw new VerbRefusal('Invalid legacy project settings');
  for (const key of Object.keys(settings)) {
    if (key !== 'policy' && Object.hasOwn(shared, key)) throw new VerbRefusal(`Legacy top-level collision: ${key}; resolve explicitly before migration`);
  }
  const project = settings as Record<string, unknown>;
  if (Object.hasOwn(project, 'id')) throw new VerbRefusal('Legacy identity collision: the mapping entry is the sole identity; remove the duplicate project id before migration');
  for (const policy of [shared.policy, project.policy]) {
    if (policy !== undefined && !object(policy)) throw new VerbRefusal('Invalid legacy policy; preserve both configured policy sources and correct their types before migration');
  }
  return { ...shared, ...project, id, policy: { ...shared.policy as object, ...project.policy as object } };
}
