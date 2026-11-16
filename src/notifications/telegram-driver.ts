import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SendDriver } from '../schedules/schedule-driver.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { humanDigest } from './human-digest.js';

type Reference = { env: string } | { file: string };
type Channel = ({ tokenEnv: string } | { tokenFile: string }) & ({ chatIdEnv: string } | { chatIdFile: string }) & {
  format?: 'compact' | 'human'; timezone?: string;
};

function readReference(reference: Reference, label: 'credential' | 'chat ID') {
  if ('env' in reference) {
    const value = process.env[reference.env];
    if (!value) throw new VerbRefusal(`Missing notification ${label} environment variable: ${reference.env}`);
    return value;
  }
  try {
    const path = reference.file.startsWith('~/') ? join(homedir(), reference.file.slice(2)) : reference.file;
    const value = readFileSync(path, 'utf8').trim();
    if (!value) throw new Error('Empty value');
    return value;
  } catch { throw new VerbRefusal(`Cannot read notification ${label} file (missing, unreadable or empty)`); }
}

/** No retries. Never propagate URLs, response bodies or transport errors containing secrets. */
export function telegramDriver(channel: Channel, http: typeof fetch = fetch, language = 'en'): SendDriver {
  const format = (message: Parameters<SendDriver['send']>[0]) => channel.format === 'compact'
    ? message.message : humanDigest(message, language, channel.timezone);
  return { format, async send(message) {
    const token = readReference('tokenEnv' in channel ? { env: channel.tokenEnv } : { file: channel.tokenFile }, 'credential');
    const target = readReference('chatIdEnv' in channel ? { env: channel.chatIdEnv } : { file: channel.chatIdFile }, 'chat ID');
    try {
      const response = await http(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: target, text: format(message), ...(channel.format === 'compact' ? {} : { parse_mode: 'HTML' }) }), signal: AbortSignal.timeout(30000),
      });
      if (!response.ok || (await response.json() as { ok?: boolean }).ok !== true) throw new Error('Send refused');
    } catch { throw new VerbRefusal('Telegram delivery failed; outcome unknown (no automatic retry)'); }
  } };
}
