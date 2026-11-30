import { checkWorkflowCi } from '../../src/ci/workflow-ci.js';
import { checkWorkflowDeliveryAdmission } from '../../src/publication/workflow-decisions.js';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { runWorkflowCheck } from '../../src/runtime/workflow-check-process.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const operations = `
  import { execFileSync } from 'node:child_process';
  export function observe(gh, started, release, completed, identity, timeout = 5000) {
    execFileSync(gh, [started, release, completed], { timeout });
    return identity;
  }
  export function refuse() { throw new Error('exact CI missing'); }
  export function exit(code) { process.exit(code); }
`;

function processFixture() {
  const directory = temporaryDirectory('workflow-check-');
  const file = (name: string) => join(directory.path, name);
  writeFileSync(file('operations.mjs'), operations);
  writeFileSync(file('gh'), '#!/bin/sh\ntouch "$1"\nwhile [ ! -e "$2" ]; do sleep 0.01; done\ntouch "$3"\n', { mode: 0o700 });
  return { ...directory, file, source: pathToFileURL(file('operations.mjs')) };
}

it('continues to run timers while a GitHub command is pending', async () => {
  const { file, source, remove } = processFixture();
  const controller = new AbortController();
  try {
    const identity = { status: 'success', base: 'a'.repeat(40), tested: 'b'.repeat(40) };
    const pending = runWorkflowCheck(source, 'observe', [file('gh'), file('started'), file('release'), file('completed'), identity], controller.signal);
    await expect.poll(() => existsSync(file('started'))).toBe(true);
    await delay(10);
    expect(existsSync(file('completed'))).toBe(false);
    writeFileSync(file('release'), '');
    await expect(pending).resolves.toEqual(identity);
  } finally { controller.abort(); remove(); }
});

it('rejects refusals, premature exits and cancellation without returning a receipt', async () => {
  const { file, source, remove } = processFixture();
  const controller = new AbortController();
  try {
    const { signal } = controller;
    await expect(runWorkflowCheck(source, 'refuse', [], signal)).rejects.toThrow('exact CI missing');
    await expect(runWorkflowCheck(source, 'exit', [1], signal)).rejects.toThrow('status 1');
    await expect(runWorkflowCheck(source, 'exit', [0], signal)).rejects.toThrow('status 0');
    await expect(runWorkflowCheck(source, 'observe', [file('gh'), file('timeout-start'), file('release'), file('completed'), {}, 100], signal)).rejects.toThrow('ETIMEDOUT');
    const pending = runWorkflowCheck(source, 'observe', [file('gh'), file('started'), file('release'), file('completed'), {}], signal);
    await expect.poll(() => existsSync(file('started'))).toBe(true);
    controller.abort(new Error('checkpoint cancelled'));
    await expect(pending).rejects.toThrow('checkpoint cancelled');
    writeFileSync(file('release'), '');
    await delay(50);
    expect(existsSync(file('completed'))).toBe(false);
    await expect(runWorkflowCheck(source, 'observe', [], signal)).rejects.toThrow('checkpoint cancelled');
  } finally { controller.abort(); remove(); }
});

it.each(['ESRCH', 'EPERM'])('rejects cancellation when signalling the worker group returns %s', async code => {
  const { file, source, remove } = processFixture();
  const controller = new AbortController();
  const kill = process.kill.bind(process);
  try {
    const pending = runWorkflowCheck(source, 'observe', [file('gh'), file('started'), file('release'), file('completed'), {}], controller.signal);
    await expect.poll(() => existsSync(file('started'))).toBe(true);
    const signalError = Object.assign(new Error('signal failed'), { code });
    const spy = vi.spyOn(process, 'kill').mockImplementationOnce((pid, signal) => {
      kill(pid, signal);
      throw signalError;
    });
    try {
      controller.abort(new Error('cancelled'));
      await expect(pending).rejects.toThrow(code === 'ESRCH' ? 'cancelled' : 'signal failed');
    } finally { spy.mockRestore(); }
  } finally { controller.abort(); remove(); }
});

it('rejects an already cancelled CI or admission checkpoint before loading project state', async () => {
  const assignment = { run: 'run', issue: 878, requirements: 'scope' };
  const candidate = { repository: 'team/project', pr: 17, head: 'a'.repeat(40) };
  const signal = AbortSignal.abort(new Error('Checkpoint cancelled'));
  await expect(checkWorkflowCi('unused.yaml', assignment, candidate, false, signal)).rejects.toThrow('Checkpoint cancelled');
  await expect(checkWorkflowDeliveryAdmission('unused.yaml', assignment, candidate, signal)).rejects.toThrow('Checkpoint cancelled');
});
