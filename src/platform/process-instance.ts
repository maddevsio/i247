import { readFileSync } from 'node:fs';

export type ProcessInstance = { state: 'running'; identity: string } | { state: 'dead' | 'unknown' };

/** Linux boot/start identity distinguishes a process from a later occupant of its PID. No signals. */
export function processInstance(pid: number): ProcessInstance {
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch (error) {
    return { state: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'dead' : 'unknown' };
  }
  try {
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (['Z', 'X'].includes(fields[0])) return { state: 'dead' };
    if (!/^\d+$/.test(fields[19])) return { state: 'unknown' };
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    return { state: 'running', identity: `${boot}:${fields[19]}` };
  } catch { return { state: 'unknown' }; }
}
