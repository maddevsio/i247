import { VerbRefusal } from '../model/verb-refusal.js';

/** Validate internal operation identity against the selected configuration. */
export function assertProject(config: { id: string }, identity: string): void {
  if (identity !== config.id) throw new VerbRefusal(`Project identity mismatch: selected ${config.id}, asserted ${identity}; select another installation with --config`);
}
