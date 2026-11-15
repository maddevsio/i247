import { z } from 'zod';
import { ciApi } from './ci-api.js';

/** Read every page; an empty page before the reported end is unavailable evidence. */
export function ciCollection<T extends { id: number }>(endpoint: string, key: string, schema: z.ZodType<T>) {
  const found = new Map<number, T>();
  for (let page = 1; ; page++) {
    const response = z.object({ total_count: z.number().int().nonnegative() }).catchall(z.unknown()).parse(ciApi(page === 1 ? endpoint : `${endpoint}&page=${page}`));
    const items = z.array(schema).parse(response[key]);
    const previous = found.size;
    for (const item of items) found.set(item.id, item);
    if (found.size >= response.total_count) return [...found.values()];
    if (found.size === previous) return null;
  }
}
