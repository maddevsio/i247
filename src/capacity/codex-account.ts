import { z } from 'zod';
import { readCodexCatalog } from './codex-session.js';
import { quotaReason } from './quota.js';

const modelCatalog = z.object({
  data: z.array(z.object({ model: z.string() })),
  nextCursor: z.string().nullable(),
});

export async function observeCodexAccount() {
  try {
    const reading = await readCodexCatalog();
    const catalog = modelCatalog.safeParse(reading.limits);
    return { status: 'confirmed', reason: 'profile_available',
      models: catalog.success ? catalog.data.data.map(model => model.model) : undefined,
      catalogComplete: catalog.success && catalog.data.nextCursor === null,
    } as const;
  } catch (error) {
    const reason = quotaReason(error);
    if (reason === 'cli_not_found') return { status: 'missing', reason: 'provider_missing' } as const;
    if (reason === 'not_logged_in') return { status: 'incompatible', reason: 'account_inaccessible' } as const;
    return { status: 'unknown', reason: 'profile_unverified' } as const;
  }
}
