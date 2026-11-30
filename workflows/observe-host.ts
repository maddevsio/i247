import { env } from 'node:process';
import { notificationReceipt } from './v17/notification.ts';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostReading, observationOperations } from './management-observation.ts';

const payload = Schema.Struct({ audience: Schema.String, id: Schema.String });

function installedOperations() {
  if (!env.HARNESS_RUNTIME) throw new Error('Configure HARNESS_RUNTIME in the T3 server environment.');
  return observationOperations(pathToFileURL(join(env.HARNESS_RUNTIME, 'current', 'dist', 'runtime') + sep).href);
}

export default T3.workflow(
  'i247-observe-host',
  { version: 7, payload },
  Effect.fn(function* (input: typeof payload.Type, context: T3RunContext) {
    const fact = yield* T3.step('record-host-fact', {
      returns: Schema.Struct({ ...payload.fields, run: Schema.String, observation: hostReading }),
    }, Effect.tryPromise(async () => (await installedOperations()).observeManagementRole(input)));
    yield* T3.step('signal-fact-audience', { returns: Schema.Boolean }, Effect.tryPromise(async () => {
      return (await installedOperations()).wakeManagementRole(fact);
    }));
    yield* T3.step('notify-host-fact', { returns: notificationReceipt }, Effect.tryPromise(async () => {
      return (await installedOperations()).notifyManagementObservation(fact, context.id);
    }));
    return fact;
  }),
);
