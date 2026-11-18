import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { getPriority, platform } from 'node:os';

export type ProcessInstance = { state: 'running'; identity: string } | { state: 'dead' | 'unknown' };
let selfIdentity: string | undefined;

function linuxInstance(pid: number): ProcessInstance {
  let boot: string;
  try { boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); }
  catch { return { state: 'unknown' }; }
  if (!/^[a-f0-9-]{36}$/.test(boot)) return { state: 'unknown' };
  let stat: string;
  try { stat = readFileSync(`/proc/${pid}/stat`, 'utf8'); }
  catch (error) {
    // hidepid=2 also returns ENOENT for live processes. Only an independent,
    // read-only kernel PID lookup can establish absence when stat is hidden.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      try { getPriority(pid); }
      catch (probe) {
        if ((probe as { info?: { code?: string } }).info?.code === 'ESRCH') return { state: 'dead' };
      }
    }
    return { state: 'unknown' };
  }
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  if (['Z', 'X'].includes(fields[0])) return { state: 'dead' };
  if (!/^\d+$/.test(fields[19])) return { state: 'unknown' };
  return { state: 'running', identity: `${boot}:${fields[19]}` };
}

/** Darwin's ps establishes absence only; a present PID never verifies a foreign instance here. */
function darwinInstance(pid: number): ProcessInstance {
  if (pid === process.pid) return { state: 'running', identity: selfIdentity ??= `self:${randomUUID()}` };
  try {
    const result = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'pid='], { encoding: 'utf8', timeout: 1000, maxBuffer: 4096 });
    if (!result.error && result.status === 1 && String(result.stdout).trim() === '' && String(result.stderr).trim() === '') return { state: 'dead' };
  } catch { /* An unavailable process source is not proof of death. */ }
  return { state: 'unknown' };
}

/** No signals: verify Linux boot/start identity, or preserve uncertainty for external Darwin instances. */
export function processInstance(pid: number): ProcessInstance {
  if (!Number.isSafeInteger(pid) || pid <= 0) return { state: 'unknown' };
  if (platform() === 'linux') return linuxInstance(pid);
  if (platform() === 'darwin') return darwinInstance(pid);
  return { state: 'unknown' };
}
