import { runMain } from './main-entry.js';

await runMain(process.argv.slice(2), import.meta.url);
