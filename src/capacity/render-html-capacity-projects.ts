import { capacityHtml } from './render-html-capacity.js';
import { htmlTabs } from '../output/html-tabs.js';
import { htmlTable } from '../output/html.js';
import type { CapacitySnapshot } from './capacity-schema.js';
import type { htmlPolicies } from '../output/html-policy.js';

export function projectCapacityHtml(snapshot: CapacitySnapshot, policies: ReturnType<typeof htmlPolicies>, now: number): string {
  if (policies.length <= 1) return capacityHtml(snapshot, policies[0]?.policy, now);
  return htmlTabs([{ title: 'Summary', content: `<p>Shared quota observations · project-specific thresholds</p>${htmlTable(['Project', 'Policy'], policies.map(entry => [entry.project, entry.policy ? 'configured' : 'thresholds not configured']))}` },
    ...policies.map((entry, index) => ({ title: entry.project, content: capacityHtml(snapshot, entry.policy, now, index) })),
  ], 'projects');
}
