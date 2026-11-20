import { z } from 'zod';
import { ciApi } from './ci-api.js';

const maximumPages = 10;
const pageSchema = z.object({ total_count: z.int().nonnegative() }).catchall(z.unknown());

/** Bound REST reads to ten pages; callers may stop once a page proves their answer. */
export function ciCollection<T extends { id: number }>(endpoint: string, key: string, schema: z.ZodType<T[]>, proven: (items: T[]) => boolean = () => false) {
  const found = new Map<number, T>();
  for (let page = 1; page <= maximumPages; page++) {
    const response = pageSchema.parse(ciApi(page === 1 ? endpoint : `${endpoint}&page=${page}`));
    const items = schema.parse(response[key]);
    const previous = found.size;
    for (const item of items) found.set(item.id, item);
    if (proven(items) || found.size >= response.total_count) return [...found.values()];
    if (found.size === previous) return null;
  }
  return null;
}
