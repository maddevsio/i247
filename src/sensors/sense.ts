import { capacitySnapshot } from '../capacity/capacity.js';
import type { CapacityOptions } from '../capacity/source-selection.js';
import { withReadOnlyCapacity } from '../capacity/observation-mode.js';
import { measureSensor, type SensorDiagnostic } from './sensor-diagnostics.js';
import type { WorkerBoard } from './thread-observation/current-roster.js';
import { threadObservationForAudience } from './thread-observation/sensor.js';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { observationAudience } from './thread-observation/subjects.js';
import { builtinSensors } from './builtin-sensors.js';
import { SensorAcquisitionFailure, sensorProcess } from './sensor-process.js';
import { defaultSensorTimeoutMs, sensorConfigSchema, teamAdviceSettings, type SensorConfig } from '../config/sensor-config.js';
import { evaluateTeamAdvice } from './team-advice.js';
import type { boardSensor } from './board-summary.js';
import { threadObservationSensor } from './thread-observation/sensor.js';
import { accountThresholds } from '../throttle/runtime.js';
import { roleCapacityRestrictions } from './capacity-brief.js';

import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';

const commandOutput = z.record(z.string(), z.json());
type AdviceSnapshots = Omit<Parameters<typeof evaluateTeamAdvice>[0], 'config' | 'settings'>;
type AdviceResult = ReturnType<typeof evaluateTeamAdvice>;
type Acquisition = ({ shared: true; inline?: true; bounded?: never; workerBoard?: WorkerBoard | null }
  | { bounded: true; shared?: never; inline?: never }
  | { inline: true; shared?: never; bounded?: never }) & { queueDeadline?: number; diagnostics?: (entry: SensorDiagnostic) => void; signal?: AbortSignal; readOnly?: boolean; capacity?: CapacityOptions };

/** Compose once from the caller's acquired cycle; absent snapshots never trigger retrieval. */
export function augmentSenseReport<T extends object>(config: FactoryConfig, report: T, snapshots?: AdviceSnapshots, role?: string): T & { teamAdvice?: AdviceResult } {
  const settings = teamAdviceSettings(config);
  if (!settings || !snapshots) return report;
  const result = evaluateTeamAdvice({ ...snapshots, config, settings });
  return { ...report, teamAdvice: { ...result, advice: result.advice.filter(item => !role || item.role === role) } };
}

function commandData(command: string[], cwd: string, timeout: number): unknown {
  const resolved = cliCommand(command);
  return JSON.parse(execFileSync(resolved[0], resolved.slice(1), {
    cwd, env: nodeEnvironment(), encoding: 'utf8', timeout, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}

function crossedThresholds(data: unknown, thresholds: SensorConfig['thresholds']) {
  return thresholds.flatMap(threshold => {
    let value: unknown = data;
    for (const key of threshold.path.split('.')) value = value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    return typeof value === 'number' && value > threshold.above ? [{ ...threshold, value }] : [];
  });
}

function observationFailure(error: unknown, timeout: number, explicit: boolean) {
  if (error instanceof SensorAcquisitionFailure) return error.observation;
  if (error instanceof VerbRefusal) throw error;
  if (error instanceof Error) {
    const code = 'code' in error ? error.code : undefined;
    if (code === 'ENOBUFS' || code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      return { status: 'unavailable' as const, reason: 'Sensor source exceeded its output limit' };
    }
    if (code === 'ETIMEDOUT' || ('killed' in error && error.killed === true)) {
      return { status: 'pending/slow' as const, reason: `Observation exceeded its ${timeout} ms deadline` };
    }
    if ('status' in error || 'cmd' in error || 'syscall' in error) {
      return { status: 'unavailable' as const, reason: 'Sensor source execution failed' };
    }
  }
  if (explicit) throw error;
  return { status: 'unavailable' as const, reason: 'Sensor source returned no valid observation' };
}

function observationWorker(settings: SensorConfig, targeted: boolean, acquisition?: Acquisition) {
  const shared = acquisition?.shared;
  const boundedBuiltin = targeted && !settings.command && settings.timeoutMs !== undefined;
  const useWorker = !acquisition?.inline && (!targeted || acquisition?.signal || acquisition?.bounded || boundedBuiltin || shared && !settings.command);
  const rawShared: true | undefined = boundedBuiltin || shared ? true : undefined;
  return { useWorker, rawShared };
}

function threadAcquisition(id: string, acquisition?: Acquisition, role?: string) {
  const thread = id === 'thread-observation' ? acquisition : undefined;
  const board = thread?.shared ? thread.workerBoard : undefined;
  const deadline = thread?.queueDeadline;
  return { board, deadline, inline: board !== undefined || deadline !== undefined || id === 'thread-observation' && Boolean(role) };
}

function readObservation(config: FactoryConfig, project: string, id: string, settings: SensorConfig, targeted: boolean,
  role: string | undefined, acquisition: Acquisition | undefined, cost: ReturnType<typeof measureSensor>['cost']) {
  if (acquisition?.capacity) return capacityObservation(config, project, settings, acquisition);
  if (id === 'capacity' && acquisition?.readOnly) rejectUntrustedCapacity(config, settings);
  const { useWorker, rawShared } = observationWorker(settings, targeted, acquisition);
  const thread = threadAcquisition(id, acquisition, role);
  if (useWorker) return sensorProcess(config, project, id, rawShared, thread.board, role, { onCost: cost, signal: acquisition?.signal, readOnly: acquisition?.readOnly });
  if (settings.command) return commandData(settings.command, config.root, settings.timeoutMs ?? defaultSensorTimeoutMs);
  if (thread.inline) return threadObservationSensor(config, project, thread.board, thread.deadline, role);
  const read = () => builtinSensors[id as keyof typeof builtinSensors].read(config, project);
  return acquisition?.readOnly ? withReadOnlyCapacity(read) : read();
}

function rejectUntrustedCapacity(config: FactoryConfig, settings: SensorConfig) {
  if (settings.command || config.capacitySource) throw new VerbRefusal('Sensor capacity has no trusted read-only preview path');
}

function capacityObservation(config: FactoryConfig, project: string, settings: SensorConfig, acquisition: Acquisition) {
  const options = acquisition.capacity!;
  if (settings.command && !options.ade && !options.native) {
    throw new VerbRefusal('Usage refresh requires a built-in capacity sensor or an explicit quota source');
  }
  const read = () => capacitySnapshot(config, project, options);
  return acquisition.readOnly ? withReadOnlyCapacity(read) : read();
}

/** One observation per selected sensor; no schedules, writes or inferred missing values. */
async function observeSense(config: FactoryConfig, project: string, sensor?: string, role?: string, acquisition?: Acquisition) {
  const configured = config.sensors ?? {};
  const registry = { ...Object.fromEntries(Object.entries(builtinSensors).map(([id, builtin]) => [id, sensorConfigSchema.parse({ enabled: 'defaultEnabled' in builtin ? builtin.defaultEnabled : true })])), ...configured };
  if (sensor && !Object.hasOwn(registry, sensor)) throw new VerbRefusal(`Unknown sensor: ${sensor}`);
  const selected = Object.entries(registry).filter(([id, settings]) => (!sensor || sensor === id) && settings.enabled && (id !== 'thread-observation' || !role || observationAudience(config, settings.audience).includes(role)) && (!role || !settings.audience.length || settings.audience.includes(role)));
  const shared = acquisition?.shared;
  const sensors = await Promise.all(selected.map(async ([id, settings]) => {
    const builtin = Object.hasOwn(builtinSensors, id) ? builtinSensors[id as keyof typeof builtinSensors] : undefined;
    if (!settings.command && !builtin) throw new VerbRefusal(`Sensor ${id} requires a command`);
    const schema = observationSchema(settings, builtin, acquisition);
    const timeout = settings.timeoutMs ?? defaultSensorTimeoutMs;
    const measurement = measureSensor(acquisition?.diagnostics, Boolean(settings.command), Boolean(config.githubReadiness?.ciSource));
    const explicit = Boolean(sensor && !acquisition?.bounded);
    let data;
    try {
      data = schema.parse(await readObservation(config, project, id, settings, Boolean(sensor), role, acquisition, measurement.cost));
    } catch (error) {
      return measurement.finish({ id, audience: settings.audience, schema: z.toJSONSchema(schema), data: null, actNow: null, thresholds: [],
        ...observationFailure(error, timeout, explicit) });
    }
    if (id === 'thread-observation' && !shared) data = commandOutput.parse(threadObservationForAudience(data, role));
    const thresholds = crossedThresholds(data, settings.thresholds);
    const belowThreshold = id === 'thread-observation' ? null : false;
    return measurement.finish({ id, audience: settings.audience, schema: z.toJSONSchema(schema), data, status: 'observed', actNow: thresholds.length > 0 ? true : belowThreshold, thresholds });
  }));
  return { version: 1, kind: 'sense', project, observedAt: new Date().toISOString(), sensors };
}

function observationSchema(settings: SensorConfig, builtin: (typeof builtinSensors)[keyof typeof builtinSensors] | undefined, acquisition?: Acquisition) {
  return settings.command && !acquisition?.capacity ? commandOutput : builtin!.schema;
}

type AcquiredReport = Awaited<ReturnType<typeof observeSense>>;

/** Recover only owning projections retained in this report; custom or absent collectors remain unknown. */
export function senseSnapshots(config: FactoryConfig, report: AcquiredReport, core: AdviceSnapshots['core'], now: number): AdviceSnapshots {
  const observed = (id: string) => (!config.sensors?.[id]?.command || id === 'capacity' && report.sensors.some(sensor => sensor.id === id && sensor.data && 'source_selection' in sensor.data && sensor.data.source_selection === 'explicit'))
    ? report.sensors.find(sensor => sensor.id === id && sensor.status === 'observed')?.data : undefined;
  const board = (observed('board') as ReturnType<typeof boardSensor.read> | undefined)?.snapshot ?? null;
  const threads = observed('thread-observation') as Awaited<ReturnType<typeof threadObservationSensor>> | undefined;
  return { now, core, board, facts: board?.tasks.map(task => task.facts) ?? null,
    capacity: observed('capacity') as AdviceSnapshots['capacity'],
    runtime: threads?.subjects?.flatMap(subject => subject.observation ? [subject.observation] : []) ?? null };
}

function forAudience(config: FactoryConfig, report: AcquiredReport, role?: string, selected?: string): AcquiredReport {
  if (!role && !selected) return report;
  const sensors = report.sensors.filter(sensor => (!selected || sensor.id === selected) && (!role || !sensor.audience.length || sensor.audience.includes(role))
    && (sensor.id !== 'thread-observation' || !role || observationAudience(config, sensor.audience).includes(role)))
    .map(sensor => {
      if (sensor.id !== 'thread-observation' || sensor.status !== 'observed' || !role) return sensor;
      const data = commandOutput.parse(threadObservationForAudience(sensor.data, role));
      const thresholds = crossedThresholds(data, config.sensors![sensor.id].thresholds);
      return { ...sensor, data, thresholds, actNow: thresholds.length ? true : null };
    });
  return { ...report, sensors };
}

export type AcquiredSense = { report: AcquiredReport; snapshots: AdviceSnapshots };
type SenseOptions = AcquiredSense | Acquisition;

function splitOptions(options?: SenseOptions) {
  if (!options) return {};
  return 'report' in options ? { supplied: options } : { acquisition: options };
}

/** A supplied cycle reuses both its report and owning facts; it never runs any collector. */
export async function sense(config: FactoryConfig, project: string, sensor?: string, role?: string, cycle?: SenseOptions) {
  const { supplied, acquisition } = splitOptions(cycle);
  if (config.id !== project || supplied && supplied.report.project !== project) throw new VerbRefusal('Unknown project');
  teamAdviceSettings(config);
  const report = supplied ? forAudience(config, supplied.report, role, sensor)
    : await observeSense(config, project, sensor, role, acquisition);
  const snapshots = supplied?.snapshots ?? senseSnapshots(config, report, undefined, Date.parse(report.observedAt));
  const result = augmentSenseReport(config, report, snapshots, role);
  const { capacity } = snapshots;
  if (supplied || acquisition?.shared || !capacity || (!capacity.products.length && !capacity.reason)) return result;
  const capacityRestrictions = roleCapacityRestrictions(config, capacity);
  const data = builtinSensors.capacity.schema.parse({ ...capacity, capacityRestrictions, accountThresholds: accountThresholds(config, capacity) });
  const sensors = result.sensors.map(sensor => sensor.id === 'capacity' ? { ...sensor, data } : sensor);
  return { ...result, sensors };
}

export { renderSense } from './sense-render.js';
