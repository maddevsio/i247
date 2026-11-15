import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SendDriver } from '../schedules/schedule-driver.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

type TokenReference = { tokenEnv: string } | { tokenFile: string };

function readCredential(reference: TokenReference) {
  if ('tokenEnv' in reference) {
    const token = process.env[reference.tokenEnv];
    if (!token) throw new VerbRefusal(`Missing notification credential environment variable: ${reference.tokenEnv}`);
    return token;
  }
  try {
    const path = reference.tokenFile.startsWith('~/') ? join(homedir(), reference.tokenFile.slice(2)) : reference.tokenFile;
    const token = readFileSync(path, 'utf8').trim();
    if (!token) throw new Error('Empty credential');
    return token;
  } catch { throw new VerbRefusal('Cannot read notification credential file (missing, unreadable or empty)'); }
}

/** No retries. Never propagate URLs, response bodies or transport errors containing secrets. */
export function telegramDriver(target: string, reference: TokenReference, http: typeof fetch = fetch): SendDriver {
  return { async send({ message }) {
    const token = readCredential(reference);
    try {
      const response = await http(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: target, text: message }), signal: AbortSignal.timeout(30000),
      });
      if (!response.ok || (await response.json() as { ok?: boolean }).ok !== true) throw new Error('Send refused');
    } catch { throw new VerbRefusal('Telegram delivery failed; outcome unknown (no automatic retry)'); }
  } };
}
