/** Read literal free text exported by Make without putting it in shell source. */
export function makeTextValues(command: string | undefined, env: NodeJS.ProcessEnv): { summary?: string; title?: string } {
  if (command === 'task-result') return { summary: env.SUMMARY ?? '' };
  if (command === 'task-new') return { title: env.TITLE ?? '' };
  throw new Error('--make-env requires task-result or task-new');
}
