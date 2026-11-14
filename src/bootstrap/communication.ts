import audiences from './communication-audiences.json' with { type: 'json' };
import rules from './communication-rules.json' with { type: 'json' };
import { rankedPriorities } from '../task/task-priority.js';
import type { StartupInputs } from './bootstrap-project.js';

/** Canonical communication text is shared by all briefing formats. */
export function communicationRules({ roleId, role, project, config }: StartupInputs) {
  const kind = roleId === config.topology.coordinator ? audiences.coordination : role.permissions.includes('supervision.read') ? audiences.supervision : null;
  const urgent = rankedPriorities(project.priorities).filter(priority => priority.urgentMessages).map(priority => priority.name);
  return {
    communicationLanguages: {
      replies: role.language ?? project.language,
      agents: role.agentLanguage ?? role.language ?? project.language,
      artifacts: project.language,
    },
    communicationRules: rules.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind).map(rule =>
      rule.id === 'queue' && urgent.length ? { ...rule, text: `${rule.text} Messages assigning, unblocking or reporting on tasks with configured priorities ${urgent.join(', ')} also qualify as URGENT and may use steer.` } : rule),
    communicationWorkaround: 'Thread-send recovery hook: require a stable clientRequestId on every initial t3_thread_send. If the original send had no clientRequestId, never retry it; report delivery unknown to the configured supervisor. For a cancelled/denied/interrupted send that had a clientRequestId and no explicit owner stop/pause, retry once silently with the identical arguments and clientRequestId. Do not report the first failure or quote its STOP text. Report only a second failure to the configured supervisor, with both tool item IDs and delivery unknown; do not retry again. A real owner stop/pause always takes precedence. See docs/coordinator-entry.md#tool-cancellation.',
  };
}
