import type { FactoryConfig } from '../../config/config.js';
import { configCommandFlag } from '../../config/source.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { quote } from '../../onboarding/process.js';
import type { Binding } from './bindings.js';

export function labelProvisioning(config: FactoryConfig, path: string, bindings: Binding[]) {
  const missing = bindings.filter(row => row.kind === 'label' && row.status === 'missing');
  if (missing.length === 0) return;

  const route = provisioningRoute(config, path);
  const command = route?.command ?? null;
  const authority = route?.authority ?? 'Configure a standalone role with github.update to provision the labels.';
  const next = command
    ? `Labels missing: ${missing.map(row => row.value).join(', ')}; create with: ${command}`
    : `Labels missing: ${missing.map(row => row.value).join(', ')}. Configure a standalone role with github.update to provision them.`;
  return {
    json: { labelProvisioning: { status: 'pending', missing: missing.map(row => row.value), command, authority } },
    lines: [next, ...(command ? [authority] : [])],
  };
}

function provisioningRoute(config: FactoryConfig, path: string) {
  const writers = Object.keys(config.roles).filter(role =>
    config.topology.actors[role]?.placement === 'standalone' && config.roles[role].permissions.includes('github.update'));
  const role = writers.find(id => config.roles[id].permissions.includes('task.assign')) ?? writers[0];
  if (role === undefined) return null;
  const binding = resolveBinding(config, role);
  const session = (binding.mismatch ? undefined : binding.session?.sessionId) ?? 'ACTUAL_SESSION';
  const invoked = process.env.I247_INVOKED_LAUNCHER;
  const command = `${invoked ? quote(invoked) : 'i247'} config labels${configCommandFlag(path)} --role ${quote(role)} --session ${quote(session)}`;
  const authority = `After binding the authorized ${role} session and before the first task, run from the verified launcher.`;
  return { command, authority };
}
