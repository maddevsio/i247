import { quickCheck } from './quick-check.ts';
process.exitCode = quickCheck() ? 0 : 1;
