import { runAdrCheck } from './adr-check.ts';

runAdrCheck(process.argv.includes('--write-index'));
