export function labelsTypeProblem(labels: readonly string[]) {
  const types = labels.filter(label => label.startsWith('type:'));
  return types.length !== 1 || types[0] === 'type:'
    ? 'Labels driver requires exactly one nonempty type:* label. Set the issue type with i247 task-edit --type or fix its GitHub labels.'
    : null;
}

export const nativeTypeProblem = 'native issue type missing; set the GitHub issue type with i247 task-edit --type.';
