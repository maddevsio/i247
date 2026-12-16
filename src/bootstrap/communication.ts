import { alias as messageAlias } from './message-alias.js';
import audiences from './communication-audiences.json' with { type: 'json' };
import rules from './communication-rules.json' with { type: 'json' };
import type { StartupInputs } from './project.js';
import { productDocumentationUrl } from '../config/product-documentation.js';

/** Canonical communication text is shared by all briefing formats. */
export function communicationRules({ caller, roleId, role, project, config }: StartupInputs, alias?: string) {
  const coordinates = role.permissions.some(permission => ['task.assign', 'delivery.execute'].includes(permission));
  const coordination = coordinates ? audiences.coordination : null;
  const kind = role.permissions.includes('supervision.read') ? audiences.supervision : coordination;
  return {
    alias: messageAlias(config, roleId, alias),
    communicationLanguages: {
      replies: role.language ?? project.language,
      agents: role.agentLanguage ?? role.language ?? project.language,
      artifacts: project.language,
    },
    communicationRules: rules.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind).map(rule => !caller || caller.backend === 't3' ? rule : { ...rule, text: rule.text.replace('through t3_thread_send', 'using the registered session') }),
    communicationWorkaround: caller && caller.backend !== 't3' ? 'Verify the available messaging capability and delivery receipt before retrying.' : `Thread-send recovery hook: require a stable clientRequestId on every initial t3_thread_send. If the original send had no clientRequestId, never retry it; report delivery unknown to the configured supervisor. For a cancelled/denied/interrupted send that had a clientRequestId and no explicit owner stop/pause, retry once silently with the identical arguments and clientRequestId. Do not report the first failure or quote its STOP text. Report only a second failure to the configured supervisor, with both tool item IDs and delivery unknown; do not retry again. A real owner stop/pause always takes precedence. See ${productDocumentationUrl('docs/coordinator-entry.md#tool-cancellation')}.`,
  };
}
