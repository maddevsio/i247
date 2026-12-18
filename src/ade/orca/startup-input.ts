import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { durationMilliseconds } from '../../config/durations.js';
import { millisecondsPerMinute, millisecondsPerSecond, secondsPerMinute } from '../../model/time-units.js';
import { orcaIntervalCron } from '../../config/schedule-config.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

const text = z.string().trim().min(1);
const profile = z.strictObject({ provider: text, model: text, effort: text.optional(), options: z.record(z.string(), z.unknown()).optional() });
const workspace = { workspaceId: text, sessionId: text.optional(), observedProfile: profile.optional() };
const interval = text.refine(value => {
  const minutes = durationMilliseconds(value) / millisecondsPerMinute;
  return Number.isInteger(minutes) && minutes > 0 && secondsPerMinute % minutes === 0;
}, 'Use a duration in whole minutes that divides an hour, such as 5m');
const plan = z.strictObject({
  installation: z.uuid(),
  roles: z.record(text, z.discriminatedUnion('mode', [
    z.strictObject({ ...workspace, mode: z.literal('chat') }),
    z.strictObject({ ...workspace, mode: z.literal('periodic'), interval, timezone: text, instruction: text, automationId: text.optional() }),
  ])),
});

export type OrcaRolePlan = z.infer<typeof plan>['roles'][string];

export function readOrcaPlan(path: string, installation: string, standalone: string[]) {
  let input: z.infer<typeof plan>;
  try { input = plan.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch { throw new VerbRefusal('Cannot read Orca startup plan. Check the JSON fields and duration shown by startup --ade orca.'); }
  if (input.installation !== installation) throw new VerbRefusal('Orca startup plan belongs to another installation; verify the selected config and plan before continuing.');
  if (Object.keys(input.roles).some(role => !standalone.includes(role))) throw new VerbRefusal('Orca startup plan may only select configured standalone roles.');
  return input.roles;
}

export function startupCron(value: string) {
  return orcaIntervalCron(durationMilliseconds(value) / millisecondsPerSecond);
}
