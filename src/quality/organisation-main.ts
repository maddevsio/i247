import { publishedMigrationErrors } from './migration-integrity.ts';
import { checkDocs } from '../documentation/documentation.js';
import { runOrganisationCheck } from './organisation.ts';
import { validateTestIsolation } from './test-isolation-policy.ts';

validateTestIsolation(process.cwd());
runOrganisationCheck();

const errors = checkDocs(process.cwd(), process.argv.includes('--refresh'));
if (process.env.GITHUB_ACTIONS === 'true') errors.push(...publishedMigrationErrors(process.cwd()));
if (errors.length) throw new Error(errors.join('\n'));
