import { roleLiteralErrors } from './role-literal-policy.js';
import { checkPlacement } from './organisation-placement.js';

export function runOrganisationCheck(root = process.cwd()): void {
  const { source, errors } = checkPlacement(root);
  const allErrors = [...roleLiteralErrors(root, source), ...errors];
  if (allErrors.length) throw new Error(allErrors.join('\n'));
}
