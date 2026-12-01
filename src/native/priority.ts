import { VerbRefusal } from '../model/verb-refusal.js';

export function priorityOptions(priorities: (string | { name: string; option?: string })[]) {
  const defaults: Record<string, string> = { critical: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };
  const options = Object.fromEntries(priorities.map(priority => {
    const name = typeof priority === 'string' ? priority : priority.name;
    const option = typeof priority === 'string' ? defaults[name] : priority.option ?? defaults[name];
    if (!option) throw new VerbRefusal(`Priority ${name} requires a native option mapping`);
    return [name, option];
  }));
  if (new Set(Object.values(options)).size !== priorities.length) throw new VerbRefusal('Native priority mappings must be unique');
  return options;
}
