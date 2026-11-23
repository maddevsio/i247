import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { assertProject } from '../config/project-identity.js';
import { localInventory } from '../findings/local-service.js';
import { localFindingSchema } from '../findings/local-records.js';

const titleLimit = 160;
const topFindingLimit = 5;

const count = z.int().nonnegative();

/** One local observation through the canonical query; the existing registry owns scheduling/audiences. */
export const localFindingsSensor = {
  schema: z.object({
    status: z.enum(['observed', 'unknown']), reason: z.string().nullable(),
    counts: z.object({ total: count, unresolved: count, repeated: count, stale: count,
      recentObservations: count, unknownObservationTimes: count }).nullable(),
    health: z.object({ valid: z.boolean(), complete: z.boolean(), initialized: z.boolean(),
      totalBytes: count, files: count, violations: z.array(z.string()), violationCount: count }).nullable(),
    top: z.array(localFindingSchema.pick({ id: true, status: true, title: true }).extend({
      title: z.string().max(titleLimit), stale: z.boolean(), occurrences: count,
    })).max(topFindingLimit),
  }),
  read(config: FactoryConfig, project: string) {
    assertProject(config, project);
    const inventory = localInventory(config, Date.now());
    const health = inventory.health;
    return { status: inventory.status, reason: inventory.reason, counts: inventory.counts,
      health: health === null ? null : { valid: health.valid, complete: health.complete, initialized: health.initialized,
        totalBytes: health.totalBytes, files: health.count, violations: health.violations, violationCount: health.violations.length },
      top: inventory.items.filter(item => item.status !== 'closed').slice(0, topFindingLimit).map(item => ({
        id: item.id, status: item.status, title: item.title.replace(/\s+/g, ' ').slice(0, titleLimit), stale: item.stale, occurrences: item.occurrences,
      })) };
  },
};
