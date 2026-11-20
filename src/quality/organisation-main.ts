import { checkDocs } from '../documentation/documentation.js';
import { runOrganisationCheck } from './organisation.ts';
import { validateTestIsolation } from './test-isolation-policy.ts';

validateTestIsolation(process.cwd());
runOrganisationCheck();

const errors = checkDocs(process.cwd(), process.argv.includes('--refresh'));
if (errors.length) throw new Error(errors.join('\n'));
