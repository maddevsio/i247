import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as markers from '../../src/delivery/delivery-marker.js';
import { configuration, candidateSha } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => vi.useRealTimers());

it('owns concurrent markers independently and removes them on success and failure', async () => {
  const directory = temporaryDirectory('delivery-marker-');
  const project = configuration().projects.example;
  project.root = directory.path;
  try {
    expect(markers.localDeliveries(project)).toEqual([]);
    await markers.withDeliveryMarker(project, 17, candidateSha, async () => {
      expect(markers.localDeliveries(project)).toMatchObject([{ pr: 17, head: candidateSha }]);
      await expect(markers.withDeliveryMarker(project, 17, candidateSha, async () => {
        expect(markers.localDeliveries(project)).toHaveLength(2);
        throw new Error('CI discovery failed');
      })).rejects.toThrow('CI discovery failed');
      expect(markers.localDeliveries(project)).toHaveLength(1);
    });
    expect(markers.localDeliveries(project)).toEqual([]);
  } finally { directory.remove(); }
});

it('ignores malformed, future and expired markers without modifying crashed invocation state', async () => {
  const directory = temporaryDirectory('delivery-marker-age-');
  const project = configuration().projects.example;
  project.root = directory.path;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  try {
    await markers.withDeliveryMarker(project, 17, candidateSha, async () => {
      const state = join(directory.path, project.delivery.queue.stateDirectory);
      fs.writeFileSync(join(state, 'invalid.delivering'), '{');
      fs.writeFileSync(join(state, 'incomplete.delivering'), '{}');
      fs.writeFileSync(join(state, 'future.delivering'), JSON.stringify({ pr: 18, head: candidateSha, startedAt: Date.now() + 2 * project.delivery.queue.ciWaitTimeoutMs + 1 }));
      fs.writeFileSync(join(state, 'other.dispatch'), '{}');
      expect(markers.localDeliveries(project)).toHaveLength(1);
      vi.advanceTimersByTime(project.delivery.queue.ciWaitTimeoutMs);
      expect(markers.localDeliveries(project)).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(markers.localDeliveries(project)).toEqual([]);
    });
  } finally { directory.remove(); }
});
