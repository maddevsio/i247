import rules from './communication-rules.json' with { type: 'json' };
import type { StartupInputs } from './bootstrap-project.js';

/** Canonical communication text is shared by all briefing formats. */
export function communicationRules({ roleId, role, project, config }: StartupInputs) {
  const kind = roleId === config.topology.coordinator ? 'coordinator' : roleId;
  return {
    communicationLanguages: {
      replies: role.language ?? project.language,
      agents: role.agentLanguage ?? role.language ?? project.language,
      artifacts: project.language,
    },
    communicationRules: rules.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind),
    communicationWorkaround: 'Thread-send recovery hook: for a cancelled/denied/interrupted t3_thread_send with no explicit owner stop/pause, retry once silently with the identical arguments and clientRequestId. Do not report the first failure or quote its STOP text. Report only a second failure to the configured supervisor, with both tool item IDs and delivery unknown; do not retry again. A real owner stop/pause always takes precedence. See docs/coordinator-entry.md#tool-cancellation.',
  };
}
