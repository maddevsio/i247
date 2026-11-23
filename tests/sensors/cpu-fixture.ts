import type { CpuInfo } from 'node:os';

export function fixtureCpus(count: number): CpuInfo[] {
  return Array.from({ length: count }, () => ({
    model: 'fixture',
    speed: 0,
    times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 },
  }));
}
