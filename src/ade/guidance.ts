import { orcaSupervisorContact } from './orca/supervisor-contact.js';
import type { FactoryConfig } from '../config/config.js';
import { t3PlacementReadback } from './t3/placement-guidance.js';
import type { Caller } from './caller.js';
import type { Session } from '../model/session.js';
import { orcaGuidance } from './orca/guidance.js';
import { t3Guidance } from './t3/guidance.js';

export interface HostGuidance {
  session: string;
  profileCatalog: string;
  observation: string;
  standingWorkspace?: string;
  placement?: () => string;
  workerPlacement?: string;
  placementTool?: (taskScoped: boolean) => string;
  recovery?: string;
  supervisorContact?: typeof orcaSupervisorContact;
  localTaskReadback?: boolean;
  coordinationGuidance?: typeof orcaGuidance.coordination;
}

const providers = { t3: t3Guidance, orca: { ...orcaGuidance, supervisorContact: orcaSupervisorContact, localTaskReadback: true, coordinationGuidance: orcaGuidance.coordination } };
const neutral: HostGuidance = {
  session: '<actual-session-id>',
  profileCatalog: 'the selected ADE’s verified profile catalog',
  observation: 'If session context observation is needed, verify the selected ADE’s observation capability before configuring a source.',
};

export function hostGuidance(backend: Caller['backend'] | undefined): HostGuidance {
  return backend ? providers[backend] : neutral;
}

export function contactHint(caller: Caller, role: string, recipient?: Session): string {
  if (!recipient) return `Confirm the registered recipient for ${role} before sending.`;
  if (!caller.backend) return `Contact the assigned ${role} using its registered session.`;
  return recipient.backend === 't3' ? providers.t3.contact(caller, role, recipient) : providers.orca.contact(caller, role, recipient);
}

export function callerGuidance(caller: Caller, selector: string) {
  const verify = 'Verify the intended ADE by rerunning from a live host chat.';
  const runtime = caller.backend === null && caller.orcaRuntimeReady ? orcaGuidance : undefined;
  const reason = caller.backend === null ? caller.reason : undefined;
  return {
    observation: caller.backend ?? runtime?.runtimeUnverified ?? [reason, verify].filter(Boolean).join(' '),
    setup: caller.backend === null ? [`${reason ? reason + ' ' : ''}${verify} Then rerun i247 setup${selector}.`] : [],
    fallback: runtime?.planningFallback(selector),
    planning: { step: 'ade-caller', checked: `The intended ADE is unverified. ${verify} For explicit local planning, add --ade t3 or --ade orca to the command below.`, next: `i247 startup${selector}` },
    retry: (command: string) => ({
      step: 'ade-caller',
      checked: command === 'diagnostics' ? reason! : [reason, runtime?.planningReady ?? verify].filter(Boolean).join(' '),
      next: command === 'diagnostics' ? `Verify the invoking ADE session and retry i247 diagnostics${selector}.`
        : runtime?.planningFallback(selector).command ?? `i247 startup${selector}`,
    }),
  };
}

export function nativeScheduleSteps(backend: 't3' | 'orca' | undefined, portable: boolean) {
  if (portable && backend === 'orca') return providers.orca.portableScheduleSteps;
  return backend ? providers[backend].scheduleSteps
    : ['Use startup from the selected ADE to verify the native timer and bind the role chat.'];
}

export function taskDestinationLink(recorded: string, environmentId?: string, threadId?: string) {
  if (providers.orca.recordedLink(recorded)) return recorded;
  return environmentId && threadId ? providers.t3.statusLink(environmentId, threadId) : undefined;
}

export function placementReadback(config: FactoryConfig, session: Session | undefined, parentRole: string, task: string, sessionId: string) {
  return session?.backend === 'orca' ? providers.orca.placementReadback(parentRole, task)
    : t3PlacementReadback(config, parentRole, task, sessionId);
}
