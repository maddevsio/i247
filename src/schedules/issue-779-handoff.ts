import { prettyJson } from '../output/json.js';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { loadConfig } from '../config/config-file.js';
import { authorize, type Actor } from '../config/authorization.js';
import { resolveBinding } from '../config/state/bindings.js';
import { coreStore } from '../config/state/core-store.js';
import { coreStateSchema, type CoreState } from '../config/state/state-schema.js';
import { processInstance } from '../platform/process-instance.js';
import { VerbRefusal } from '../model/verb-refusal.js';

// Issue 779 only: manually invoked artifact, never an automatic recovery entry.
const captureSchema = z.strictObject({
  installation: coreStateSchema.shape.installation.extend({ config: z.string().min(1) }),
  actor: z.strictObject({ role: z.string().min(1), sessionId: z.string().min(1) }),
  provenance: z.string().trim().min(1), capturedAt: z.iso.datetime(),
  pid: z.int().positive(), instance: z.string().min(1),
  guards: coreStateSchema.shape.guards,
});
const exitSchema = z.strictObject({ pid: z.int().positive(), instance: z.string().min(1),
  code: z.literal(0), signal: z.null(), observedAt: z.iso.datetime(), provenance: z.string().trim().min(1) });
type Capture = z.infer<typeof captureSchema>;
export const stoppedSchema = z.strictObject({ capture: captureSchema, exit: exitSchema, receipts: coreStateSchema.shape.schedules.unwrap() });

function refuse(detail: string): never { throw new VerbRefusal(`Issue 779 handoff refused: ${detail}; no guards retired`); }

function operator(config: FactoryConfig, actor: Actor, state: CoreState | undefined) {
  authorize(config, actor, 'config.operational');
  if (!state) return refuse('installation missing');
  const binding = resolveBinding(config, actor.role);
  const observed = { session: binding.threadId, availability: binding.stateStatus, mismatch: binding.mismatch };
  if (!isDeepStrictEqual(observed, { session: actor.sessionId, availability: 'available', mismatch: false })) refuse('operator binding unavailable or changed');
  return state;
}

const legacyGuardSchema = z.strictObject({ pid: z.number(), source: z.string(), observedAt: z.iso.datetime() });

function legacyGuards(state: CoreState, pid: number) {
  const selected: CoreState['guards'] = {};
  for (const [key, source] of [['schedule-loop', 'Actual schedule loop startup'], [`process:${pid}`, 'Actual foreground schedule writer']]) {
    const guard = legacyGuardSchema.parse(state.guards[key]);
    if (guard.pid !== pid || guard.source !== source) refuse('legacy guard identity changed');
    selected[key] = guard;
  }
  return selected;
}

/** Capture while the known a822 predecessor is still alive, before SUP sends STOP. */
export function capture779Predecessor(config: FactoryConfig, actor: Actor, pid: number, provenance: string) {
  const state = operator(config, actor, coreStore(config).read());
  const actual = processInstance(pid);
  if (actual.state !== 'running') return refuse('pre-STOP instance is not verified running');
  const lock = join(config.root, '.state/schedule.lock');
  if (!existsSync(lock) || existsSync(join(lock, 'owner.json'))) refuse('expected active ownerless legacy lock');
  const guards = legacyGuards(state, pid);
  return captureSchema.parse({ installation: state.installation, actor, provenance, capturedAt: new Date().toISOString(),
    pid, instance: actual.identity, guards });
}

function legacyReceipts(state: CoreState, pid: number) {
  const receipts = Object.fromEntries(Object.entries(state.schedules ?? {}).filter(([, receipt]) =>
    receipt.installationId === state.installation.id && receipt.backend === 'i247' && receipt.schedulerId === String(pid) && receipt.enabled === true));
  if (Object.values(receipts).some(receipt => receipt.processInstance !== undefined)) refuse('receipt is not from the PID-only legacy predecessor');
  return receipts;
}

function stoppedState(config: FactoryConfig, actor: Actor, state: CoreState | undefined, capture: Capture, exit: z.infer<typeof exitSchema>) {
  state = operator(config, actor, state);
  if (!isDeepStrictEqual(actor, capture.actor)) refuse('capturing operator changed');
  if (exit.pid !== capture.pid || exit.instance !== capture.instance) refuse('EXIT does not bind the captured predecessor');
  if (Date.parse(exit.observedAt) < Date.parse(capture.capturedAt) || Date.parse(exit.observedAt) > Date.now()) refuse('EXIT chronology unverified');
  if (existsSync(join(config.root, '.state/schedule.lock'))) refuse('scheduler lock must already be absent');
  if (!isDeepStrictEqual(state.installation, capture.installation)) refuse('installation changed');
  if (!isDeepStrictEqual(legacyGuards(state, capture.pid), capture.guards)) refuse('predecessor guard CAS changed');
  return state;
}

/** Read the final receipts after the active pass has finished and actual EXIT is confirmed; save nothing. */
export function snapshot779Exit(config: FactoryConfig, actor: Actor, captured: unknown, confirmedExit: unknown) {
  const capture = captureSchema.parse(captured), exit = exitSchema.parse(confirmedExit);
  authorize(config, actor, 'config.operational');
  return coreStore(config).update(state => {
    state = stoppedState(config, actor, state, capture, exit);
    return stoppedSchema.parse({ capture, exit, receipts: legacyReceipts(state, capture.pid) });
  });
}

/** SUP supplies its actual controlling-parent/service EXIT receipt; UNKNOWN is never treated as death. */
export function retire779Guards(config: FactoryConfig, actor: Actor, stopped: unknown) {
  const { capture, exit, receipts } = stoppedSchema.parse(stopped);
  authorize(config, actor, 'config.operational');
  return coreStore(config).update((state, save) => {
    state = stoppedState(config, actor, state, capture, exit);
    if (Object.keys(legacyReceipts(state, capture.pid)).length) refuse('native receipt retirement missing or changed');
    for (const [key, receipt] of Object.entries(receipts)) {
      const disabled = { ...receipt, enabled: false, nextRunAt: null, availability: 'observed', observedAt: exit.observedAt, source: exit.provenance };
      if (!isDeepStrictEqual(state.schedules?.[key], disabled)) refuse('native receipt retirement missing or changed');
    }
    const keys = ['schedule-loop', `process:${capture.pid}`];
    for (const key of keys) delete state.guards[key];
    save(state);
    return { retired: keys, predecessor: { pid: capture.pid, instance: capture.instance }, source: exit.provenance };
  });
}

function runArtifact([stage, configFile, actorFile, ...args]: string[]) {
  if (!['capture', 'snapshot', 'retire'].includes(stage)) refuse('choose capture, snapshot or retire');
  const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
  const config = loadConfig(configFile), actor = captureSchema.shape.actor.parse(read(actorFile));
  let result;
  switch (stage) {
    case 'capture': result = capture779Predecessor(config, actor, Number(args[0]), args[1]); break;
    case 'snapshot': result = snapshot779Exit(config, actor, read(args[0]), read(args[1])); break;
    default: result = retire779Guards(config, actor, read(args[0]));
  }
  const output = prettyJson(result) + '\n';
  if (stage === 'retire') process.stdout.write(output);
  else writeFileSync(args[2], output, { mode: 0o600, flag: 'wx' });
}

const [, entrypoint, ...arguments_] = process.argv;
if (entrypoint && existsSync(entrypoint) && realpathSync(entrypoint) === fileURLToPath(import.meta.url)) runArtifact(arguments_);
