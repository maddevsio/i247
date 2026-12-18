import { contactHint } from '../ade/guidance.js';
import { resolveBinding } from '../config/state/bindings.js';
import { productDocumentationUrl } from '../config/product-documentation.js';
import { alias as messageAlias } from './message-alias.js';
import audiences from './communication-audiences.json' with { type: 'json' };
import rules from './communication-rules.json' with { type: 'json' };
import type { StartupInputs } from './project.js';

/** Canonical communication text is shared by all briefing formats. */
export function communicationRules({ ade, caller, roleId, role, project, config }: StartupInputs, alias?: string) {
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
      .map(rule => rule.id === 'relay' ? { ...rule, text: relayGuidance(rule.text, project, caller) } : rule),
    communicationWorkaround: ade.recovery ?? `Verify the available messaging capability and delivery receipt before retrying. See ${productDocumentationUrl('docs/principles.md#communication')}.`,
  };
}

function relayGuidance(text: string, project: StartupInputs['project'], caller?: StartupInputs['caller']) {
  const recipients = project.workflow?.entry?.roles
    ?? Object.keys(project.roles).filter(id => project.roles[id].permissions.includes('task.assign'));
  const observed = caller ?? { backend: null, sessionId: null };
  const routes = recipients.map(role => {
    const binding = resolveBinding(project, role);
    return binding.mismatch ? `Reconcile the configured and registered bindings for ${role} before sending.`
      : contactHint(observed, role, binding.session);
  });
  return text.replace('<relay-destinations>', routes.join(' ') || 'No workflow recipient is configured.');
}
