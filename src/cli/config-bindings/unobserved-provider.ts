import type { observeOrcaAgentInventory } from '../../ade/orca/agent-inventory.js';
import type { Binding } from './bindings.js';

export function unobservedProvider(provider: string,
  inventory: ReturnType<typeof observeOrcaAgentInventory>): Pick<Binding, 'status' | 'reason' | 'detail'> {
  const manual = `Verify the ${provider} CLI, account and effective model in the target ADE.`;
  if (inventory?.agents.has(provider)) {
    const constraint = inventory.modelSelectionUnsupported(provider)
      ? 'Orca does not support selecting the configured model at launch.'
      : 'Launch selection for the configured model is unverified.';
    return { status: 'unknown', reason: 'provider_unobserved',
      detail: `Orca lists ${provider} as installed and enabled. i247 does not observe its account or quota. ${constraint} ${manual}` };
  }
  if (inventory?.complete) {
    return { status: 'missing', reason: 'provider_not_in_host_inventory',
      detail: `The Orca inventory of enabled agent CLIs does not list ${provider}. ${manual}` };
  }
  return { status: 'unknown', reason: 'provider_inventory_unverified',
    detail: `The host inventory could not confirm whether ${provider} is installed and launchable. ${manual}` };
}
