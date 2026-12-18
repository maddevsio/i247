import { productDocumentationUrl } from '../config/product-documentation.js';
import { alias as messageAlias } from './message-alias.js';
import audiences from './communication-audiences.json' with { type: 'json' };
import rules from './communication-rules.json' with { type: 'json' };
import type { StartupInputs } from './project.js';

/** Canonical communication text is shared by all briefing formats. */
export function communicationRules({ ade, roleId, role, project, config }: StartupInputs, alias?: string) {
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
    communicationRules: rules.filter(rule => rule.appliesTo === 'all' || rule.appliesTo === kind)
      .map(rule => ({ ...rule, text: rule.text.replace('<message-route>', ade.messageRoute ?? 'using the registered session') })),
    communicationWorkaround: ade.recovery ?? `Verify the available messaging capability and delivery receipt before retrying. See ${productDocumentationUrl('docs/principles.md#communication')}.`,
  };
}
