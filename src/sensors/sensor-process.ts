import type { GithubAccountingSnapshot } from '../github/github-accounting.js';
import type { WorkerBoard } from './thread-observation/current-roster.js';
import { execFile, spawn } from 'node:child_process';
import type { FactoryConfig } from '../config/config.js';
import { defaultSensorTimeoutMs } from '../config/sensor-config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { selectedConfigSource } from '../config/config-source.js';

type AcquisitionFailure = { status: 'pending/slow' | 'unavailable'; reason: string };
type WorkerOutput = ({ data: unknown } | { failure: AcquisitionFailure } | { error: 'refused' | 'evaluation' }) & { cost: GithubAccountingSnapshot };

export class SensorAcquisitionFailure extends Error {
  constructor(readonly observation: AcquisitionFailure) { super(observation.reason); }
}

const outputLimit = 1048576;
const maxPublicationReserveMs = 250;
const publicationReserveDivisor = 4;
type WorkerReply = (failure: Error | null, stdout: string, stderr: string) => void;

/** A detached POSIX group bounds the worker and its configured metadata subprocesses together. */
function groupWorker(args: string[], input: string, timeout: number, reply: WorkerReply, signal?: AbortSignal) {
  const child = spawn(process.execPath, args, { detached: true, stdio: 'pipe' });
  let failure: Error | null = null;
  function stop(error: Error) {
    if (failure) return;
    failure = error;
    if (child.pid !== undefined) {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (signalError) {
        // The group can exit just before the deadline or output-limit signal.
        if ((signalError as NodeJS.ErrnoException).code !== 'ESRCH') failure = signalError as Error;
      }
    }
  }
  const expire = () => stop(Object.assign(new Error('Sensor deadline elapsed'), { code: 'ETIMEDOUT' }));
  const deadline = setTimeout(expire, timeout);
  if (signal?.aborted) expire();
  else signal?.addEventListener('abort', expire, { once: true });
  const output = [child.stdout, child.stderr].map(stream => {
    let value = '';
    stream.setEncoding('utf8').on('data', (chunk: string) => {
      if (failure) return;
      value += chunk;
      if (Buffer.byteLength(value) <= outputLimit) {
        return;
      }

      value = '';
      stop(Object.assign(new Error('Sensor worker output limit exceeded'), { code: 'ENOBUFS' }));
    });
    return () => value;
  });
  child.once('error', error => { failure ??= error; });
  child.stdin.on('error', error => { stop(error); });
  child.once('close', status => {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', expire);
    reply(failure ?? (status === 0 ? null : Object.assign(new Error('Sensor worker failed'), { status })), output[0](), output[1]());
  });
  child.stdin.end(input);
}

/** A process boundary lets the deadline interrupt synchronous GitHub and command readers too. */
export function sensorProcess(config: FactoryConfig, project: string, sensor: string, rawShared?: true, workerBoard?: WorkerBoard | null, role?: string, options?: { onCost?: (cost: GithubAccountingSnapshot) => void; signal?: AbortSignal; readOnly?: boolean }): Promise<unknown> {
  const module = new URL('./sense.js', import.meta.url);
  const accounting = new URL('../github/github-accounting.js', import.meta.url);
  const refusal = new URL('../model/verb-refusal.js', import.meta.url);
  const configSource = new URL('../config/config-source.js', import.meta.url);
  const capacityMode = new URL('../capacity/capacity-observation-mode.js', import.meta.url);
  const script = `import { githubAccountingSnapshot, withGithubCommand } from ${JSON.stringify(accounting.href)};
    import { VerbRefusal } from ${JSON.stringify(refusal.href)};
    import { sense } from ${JSON.stringify(module.href)};
    import { withReadOnlyCapacity } from ${JSON.stringify(capacityMode.href)};
    import { setConfigSource } from ${JSON.stringify(configSource.href)};
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    const { config, source, project, sensor, rawShared, workerBoard, queueDeadline, role, readOnly } = JSON.parse(input);
    if (source) setConfigSource(config, source);
    await withGithubCommand(async () => {
      try {
        const cycle = rawShared ? { shared: true, inline: true, workerBoard, queueDeadline } : { inline: true, queueDeadline };
        const read = () => sense(config, project, sensor, sensor === 'thread-observation' ? role : undefined, cycle);
        const { data, status, reason } = (await (readOnly ? withReadOnlyCapacity(read) : read())).sensors[0];
        const cost = githubAccountingSnapshot();
        console.log(JSON.stringify(status === 'observed' ? { data, cost } : { failure: { status, reason }, cost }));
      } catch (error) {
        console.log(JSON.stringify({ error: error instanceof VerbRefusal ? 'refused' : 'evaluation', cost: githubAccountingSnapshot() }));
      }
    });
  `;
  const args = ['--input-type=module', '-e', script];
  const timeout = config.sensors?.[sensor]?.timeoutMs ?? defaultSensorTimeoutMs;
  // Reserve time inside the worker deadline for abort, projection and the stdout reply.
  const queueDeadline = sensor === 'thread-observation'
    ? Date.now() + timeout - Math.min(maxPublicationReserveMs, Math.ceil(timeout / publicationReserveDivisor))
    : undefined;
  const input = JSON.stringify({ config, source: selectedConfigSource(config, 'invocation'), project, sensor, rawShared,
    workerBoard: workerBoard && { tasks: workerBoard.tasks }, queueDeadline, role, readOnly: options?.readOnly });
  return new Promise((resolve, reject) => {
    const reply: WorkerReply = (error, stdout, stderr) => {
      const counts = /github calls: .*/.exec(stderr)?.[0];
      if (counts) process.stderr.write(`sensor ${sensor}: ${counts}\n`);
      if (error) { reject(error); return; }
      try {
        const output = JSON.parse(stdout) as WorkerOutput;
        options?.onCost?.(output.cost);
        if ('failure' in output) reject(new SensorAcquisitionFailure(output.failure));
        else if ('error' in output) reject(output.error === 'refused' ? new VerbRefusal('Sensor evaluation refused by the worker')
          : new Error('Sensor evaluation failed before producing an observation'));
        else resolve(output.data);
      } catch (error) { reject(error); }
    };
    if (sensor === 'thread-observation' || options?.signal) groupWorker(args, input, timeout, reply, options?.signal);
    else execFile(process.execPath, args, { timeout, maxBuffer: outputLimit, encoding: 'utf8' }, reply).stdin!.end(input);
  });
}
