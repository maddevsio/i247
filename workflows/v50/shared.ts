export const scope = Schema.Struct({
  run: Schema.String,
  issue: Schema.Number,
  requirements: Schema.String,
});
export const runtime = Schema.Struct({ configPath: Schema.String, runtimeRoot: Schema.String, launcherPath: Schema.String });
export const model = Schema.Struct({ instanceId: Schema.String, model: Schema.String });
export function briefingInstructions(launcherPath: string, configPath: string, role: string, issue?: number, revision?: number, purpose?: 'review' | 'acceptance') {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const section = purpose ? `startup-${purpose}` : 'startup';
  const command = ['node', quote(launcherPath), 'briefing', '--config', quote(configPath), '--role', quote(role),
    ...(issue === undefined ? [] : ['--issue', String(issue)]), '--section', section].join(' ');
  const briefing = revision === undefined ? command : `I247_POLICY_REVISION=${revision} ${command}`;
  return [
    'Run this startup briefing command once before acting:',
    briefing,
    'If the command tool returns a background command ID, wait for that same command by ID until it exits.',
    'After exit 0, read the required briefing sections and list their titles in sectionsRead.',
    'If your command tool limits output, you may capture stdout and stderr in separate temporary files on the initial invocation.',
    `To read any required section independently, replace the section selector with --section '${section}:<exact section title>' using the headings in the output.`,
    'Report any command failure.',
  ].join('\n');
}

export function* briefingOmission(paths: typeof runtime.Type, read: readonly string[], purpose?: 'review' | 'acceptance') {
  const source = new URL('../bootstrap/startup-sections.js', paths.runtimeRoot);
  const { missingStartupSections } = yield* Effect.tryPromise(() => import(source.href) as Promise<typeof import('../../src/bootstrap/startup-sections.js')>);
  const missing = missingStartupSections(read, purpose !== undefined);
  return missing.length ? `Missing required briefing sections: ${missing.join(', ')}` : null;
}

export function* openRole(step: string, paths: typeof runtime.Type, role: string, issue: number | undefined, target: T3AgentTarget, purpose?: 'review' | 'acceptance') {
  const opened = yield* T3.agent(step, {
    ...target,
    brief: `${briefingInstructions(paths.launcherPath, paths.configPath, role, issue, undefined, purpose)} Leave assignments, edits and publication for a separate step.`,
    returns: Schema.Struct({ sectionsRead: Schema.Array(Schema.String) }),
  });
  const omission = yield* briefingOmission(paths, opened.value.sectionsRead, purpose);
  if (omission) return yield* T3.stop(`${role}: ${omission}`);
  return opened.thread;
}

export function taskOperations(path: string) {
  return import(new URL('../task/workflow-task-admission.js', path).href) as Promise<typeof import('../../src/task/workflow-task-admission.js')>;
}

export function worktreeTarget(project: string, selectedModel: typeof model.Type, title: string, baseRef: string, branch: string, startFromOrigin: boolean): T3AgentTarget {
  return { project, model: selectedModel, title, workspace: { type: 'worktree', baseRef, branch, startFromOrigin } };
}
