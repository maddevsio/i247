import { readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registeredCommands, type Registration } from './registration.js';

const extension = extname(fileURLToPath(import.meta.url));
const directory = new URL('./', import.meta.url);
for (const entry of readdirSync(directory, { withFileTypes: true })) {
  if (entry.isDirectory()) await import(new URL(`${entry.name}/entry${extension}`, directory).href);
}

export const commandRegistrations: Registration[] = registeredCommands();
