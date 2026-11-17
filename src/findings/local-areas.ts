import type { OwnedArea } from '../state/directory-health.js';
import { localFindingSchema, localObservationSchema } from './local-records.js';

/** No automatic expiry: unresolved records, source history and linked evidence stay intact. */
export function findingAreas(): OwnedArea[] {
  return [
    { name: 'findings', validate: input => localFindingSchema.safeParse(input).success, disposable: () => false },
    { name: 'observations', validate: input => localObservationSchema.safeParse(input).success, disposable: () => false },
  ];
}
