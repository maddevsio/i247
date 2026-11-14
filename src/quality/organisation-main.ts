import { checkDocs } from '../documentation/documentation.js';
import { runOrganisationCheck } from './organisation.ts';

runOrganisationCheck();

const errors = checkDocs(process.cwd(), process.argv.includes('--refresh'));
if (errors.length) throw new Error(errors.join('\n'));
