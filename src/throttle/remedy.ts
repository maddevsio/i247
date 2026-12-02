export type RemedyContext = {
  order: ('credits' | 'reset' | 'notify' | 'narrow' | 'stop')[];
  max?: number; resets: number | null; keep: number; usable: boolean; credits: boolean;
};

/** Planning never spends capacity. A pending reset does not restrict admission. */
export function thresholdRemedy(context: RemedyContext | undefined, fallback: 'notify' | 'narrow' | 'stop'): { strategy: 'notify' | 'reset' | 'narrow' | 'stop'; credits: boolean; selected: string; skipped: string[] } {
  const skipped: string[] = [];
  for (const entry of context?.order ?? []) {
    if (entry === 'credits' && context!.credits) return { strategy: fallback, credits: true, selected: entry, skipped };
    if (entry === 'reset' && context!.usable && context!.resets !== null && context!.resets > context!.keep) return { strategy: 'reset', credits: false, selected: entry, skipped };
    if (entry === 'notify' || entry === 'narrow' || entry === 'stop') return { strategy: entry, credits: false, selected: entry, skipped };
    skipped.push(entry === 'credits' ? 'credits: no fresh available credits' : 'reset: unavailable, reserved or window budget exhausted');
  }
  return { strategy: fallback, credits: false, selected: fallback, skipped };
}
