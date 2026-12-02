export const scope = Schema.Struct({
  run: Schema.String,
  issue: Schema.Number,
  requirements: Schema.String,
});
export const runtime = Schema.Struct({ configPath: Schema.String, runtimeRoot: Schema.String, launcherPath: Schema.String });
export const model = Schema.Struct({ instanceId: Schema.String, model: Schema.String });
export function briefingInstructions(launcherPath: string, configPath: string, role: string, issue?: number, revision?: number) {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const command = ['node', quote(launcherPath), 'briefing', '--config', quote(configPath), '--role', quote(role),
    ...(issue === undefined ? [] : ['--issue', String(issue)]), '--format', 'json'].join(' ');
  return [
    'Run this command once before acting:',
    revision === undefined ? command : `I247_POLICY_REVISION=${revision} ${command}`,
    'Read the complete JSON and the shared and role-specific context it points to. Use it for instructions, permissions, and the current workflow route.',
  ].join('\n');
}

export function* openRole(step: string, configPath: string, launcherPath: string, role: string, issue: number | undefined, target: T3AgentTarget) {
  const opened = yield* T3.agent(step, {
    ...target,
    brief: `${briefingInstructions(launcherPath, configPath, role, issue)} Confirm full briefing read as briefingRead. Leave assignments, edits and publication for a separate step.`,
    returns: Schema.Struct({ briefingRead: Schema.Boolean }),
  });
  if (!opened.value.briefingRead) return yield* T3.stop(`Briefing was not confirmed for ${role}`);
  return opened.thread;
}

export function taskOperations(path: string) {
  return import(new URL('../task/workflow-task-admission.js', path).href) as Promise<typeof import('../../src/task/workflow-task-admission.js')>;
}

export function worktreeTarget(project: string, selectedModel: typeof model.Type, title: string, baseRef: string, branch: string, startFromOrigin: boolean): T3AgentTarget {
  return { project, model: selectedModel, title, workspace: { type: 'worktree', baseRef, branch, startFromOrigin } };
}
