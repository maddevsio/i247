import { publishedMigrationErrors } from '../../src/quality/migration-integrity.ts';
import { checkDocs } from './documentation.js';
import { runOrganisationCheck } from '../../src/quality/organisation.ts';
import { validateTestIsolation } from '../../src/quality/test-isolation-policy.ts';
import { checkSourcePortability } from '../../src/quality/source-portability.ts';

validateTestIsolation(process.cwd());
runOrganisationCheck();
checkSourcePortability(process.cwd());

const errors = checkDocs(process.cwd(), process.argv.includes('--refresh'));
if (process.env.GITHUB_ACTIONS === 'true') errors.push(...publishedMigrationErrors(process.cwd()));
if (errors.length) throw new Error(errors.join('\n'));
