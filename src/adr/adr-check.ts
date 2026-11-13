import { validateAdrCatalog } from './adr-catalog.ts';

export function runAdrCheck() {
  try {
    console.log(`Architecture decision catalog: ${validateAdrCatalog('docs/adr', '.')} records valid`);
  } catch (error) {
    console.error((error as Error).message.replaceAll(/\s+/g, ' '));
    process.exitCode = 1;
  }
}
