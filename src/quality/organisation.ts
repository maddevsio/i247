import { guidanceOwnershipErrors } from './guidance-ownership.js';
import { migrationRegistrationErrors } from './migration-integrity.js';
import { roleLiteralErrors } from './role-literal-policy.js';
import { checkPlacement } from './organisation-placement.js';

export function runOrganisationCheck(root = process.cwd()): void {
  const { source, errors } = checkPlacement(root);
  const allErrors = [...roleLiteralErrors(root, source), ...errors, ...guidanceOwnershipErrors(root, source), ...migrationRegistrationErrors(root, source)];
  if (allErrors.length) throw new Error(allErrors.join('\n'));
}
