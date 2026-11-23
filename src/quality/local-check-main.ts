import { localCheck } from './local-check.ts';

const [, , ...args] = process.argv;
try { process.exitCode = await localCheck(args); }
catch (error) { console.error(String(error)); process.exitCode = 1; }
