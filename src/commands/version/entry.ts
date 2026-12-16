import { fileURLToPath } from 'node:url';
import { registerCommand } from '../registration.js';
import { renderVersion } from '../../runtime/version-info.mjs';

registerCommand({
  name: 'version', order: 1, inputs: '[--format text|json]', permission: null,
  description: 'Show local package version, build origin and source SHA',
  load: async () => ({ values, write }) => write(renderVersion(fileURLToPath(new URL('../../..', import.meta.url)), values.format)),
});
