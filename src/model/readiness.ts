/** Shared issue context combines configured task defaults with the selected project. */
export type IssueReadiness<Project extends { taskDefaults?: unknown }> = Project
  & NonNullable<Project['taskDefaults']> & { issue: number };
