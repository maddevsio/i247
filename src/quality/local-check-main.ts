import { localCheck } from './local-check.ts';

try { process.exitCode = await localCheck(process.argv.slice(2)); }
catch (error) { console.error(String(error)); process.exitCode = 1; }
