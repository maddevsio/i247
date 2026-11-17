import { VerbRefusal } from '../model/verb-refusal.js';

/** Compatibility selectors only assert the selected configuration's identity. */
export function assertProject(config: { id: string }, identity: string): void {
  if (identity !== config.id) throw new VerbRefusal(`Project identity mismatch: selected ${config.id}, asserted ${identity}; select another installation with --config`);
}
