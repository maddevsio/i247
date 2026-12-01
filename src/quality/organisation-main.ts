import { migrationAppendErrors } from './migration-placement.ts';
import { checkDocs } from '../documentation/documentation.js';
import { runOrganisationCheck } from './organisation.ts';
import { validateTestIsolation } from './test-isolation-policy.ts';

if (process.argv.includes('--placement-only')) {
  runOrganisationCheck(process.cwd(), true);
} else {
  validateTestIsolation(process.cwd());
  runOrganisationCheck();
  const errors = checkDocs(process.cwd(), process.argv.includes('--refresh'));
  if (process.env.GITHUB_ACTIONS === 'true') errors.push(...migrationAppendErrors(process.cwd()));
  if (errors.length) throw new Error(errors.join('\n'));
}
