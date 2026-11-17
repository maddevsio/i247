import { runHealthCheck } from './health-check.ts';

runHealthCheck(process.argv.includes('--check'));
