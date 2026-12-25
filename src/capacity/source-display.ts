import type { CapacitySnapshot } from './schema.js';

type Source = Pick<CapacitySnapshot, 'ade' | 'source' | 'source_selection' | 'reason'>;
const choices = 'Select --ade orca, --ade t3, or --native.';

export function quotaSourceLines({ ade, source, source_selection, reason }: Source): string[] {
  if (reason === 'ambiguous') return ['Quota source: ambiguous · both Orca and T3 are available', choices];
  if (ade) {
    const heading = `ade: ${ade} (${source_selection === 'explicit' ? 'explicit' : 'auto-detected'})`;
    if (reason === 'command_failed') return [heading, `Quota source unavailable · verify the local ${ade} runtime and authentication.`];
    return [heading];
  }
  if (source === 'builtin') return ['source: native (explicit)'];
  if (source === 'command') return ['source: configured command'];
  return ['Quota source unavailable · no verified ADE', choices];
}
