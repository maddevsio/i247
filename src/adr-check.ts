import { validateAdrCatalog } from './adr-catalog.ts';

export function runAdrCheck(writeIndex: boolean) {
  try {
    console.log(`ADR catalog: ${validateAdrCatalog('docs/adr', writeIndex)} records valid`);
  } catch (error) {
    console.error((error as Error).message.replaceAll(/\s+/g, ' '));
    process.exitCode = 1;
  }
}
