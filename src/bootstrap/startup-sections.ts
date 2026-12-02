export const startupSections = {
  context: 'Project and role context',
  rules: 'Role rules',
  route: 'Workflow route',
  decision: 'Independent decision',
  checks: 'Checks and next action',
} as const;

export function startupSectionTitles(independentDecision: boolean): readonly string[] {
  const { context, rules, route, decision, checks } = startupSections;
  return independentDecision ? [context, rules, route, decision, checks] : [context, rules, route, checks];
}

export function missingStartupSections(read: readonly string[], independentDecision: boolean) {
  return startupSectionTitles(independentDecision).filter(title => !read.includes(title));
}
