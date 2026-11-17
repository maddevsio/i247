import { runHealthCheck } from './health-check.ts';
import { runDuplicateCheck } from './duplicate-check.ts';

if (process.argv.includes('--duplicates')) runDuplicateCheck();
else runHealthCheck(process.argv.includes('--check'));
