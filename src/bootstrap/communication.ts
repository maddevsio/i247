import audiences from './communication-audiences.json' with { type: 'json' };
import rules from './communication-rules.json' with { type: 'json' };
import type { StartupInputs } from './bootstrap-project.js';

/** Canonical communication text is shared by all briefing formats. */
export function communicationRules({ roleId, role, project, config }: StartupInputs) {
  const kind = roleId === config.topology.coordinator ? audiences.coordination : role.permissions.includes('supervision.read') ? audiences.supervision : null;
  return {
    communicationLanguages: {
      replies: role.language ?? project.language,
      agents: role.agentLanguage ?? role.language ?? project.language,
      artifacts: project.language,
    },
    communicationRules: rules.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind),
    communicationWorkaround: 'Transport cancellation workaround: see docs/coordinator-entry.md#tool-cancellation; cancellation is not an owner instruction.',
  };
}
