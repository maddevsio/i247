import type { z } from 'zod';
import type { boardIssue } from './board-graphql-schema.js';
import { taskLabelEqual } from '../config/policy.js';

export function epicAction(issue: z.infer<typeof boardIssue>, issues: z.infer<typeof boardIssue>[], coordinator: string) {
  const related = issues.filter(child => child.native.parent?.id === issue.native.id).map(child => child.native);
  const children = [...new Map([...related, ...issue.native.subIssues.nodes].map(child => [child.id, child])).values()].sort((a, b) => a.number - b.number);
  if (!children.length && !issue.labels.some(label => taskLabelEqual(label.name, 'epic'))) return null;
  const states = children.map(child => `#${child.number} ${child.state.toLowerCase()}`).join(', ');
  const close = children.length > 0 && children.every(child => child.state === 'CLOSED');
  return { actor: coordinator, next: `epic · children: ${states || '—'}${close ? ' · close when all children closed' : ''}`, actionable: false };
}

