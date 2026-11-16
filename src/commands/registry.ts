import { readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registeredCommands, type Registration } from './registration.js';

const extension = extname(fileURLToPath(import.meta.url));
const directory = new URL('./', import.meta.url);
// Entries register independently; registeredCommands owns the public order.
await Promise.all(readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => import(new URL(`${entry.name}/entry${extension}`, directory).href)));

export const commandRegistrations: Registration[] = registeredCommands();
