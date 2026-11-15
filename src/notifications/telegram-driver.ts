import type { SendDriver } from '../schedules/schedule-driver.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

/** No retries. Never propagate URLs, response bodies or transport errors containing secrets. */
export function telegramDriver(target: string, tokenEnv: string, http: typeof fetch = fetch): SendDriver {
  return { async send({ message }) {
    const token = process.env[tokenEnv];
    if (!token) throw new VerbRefusal(`Missing notification credential environment variable: ${tokenEnv}`);
    try {
      const response = await http(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: target, text: message }), signal: AbortSignal.timeout(30000),
      });
      if (!response.ok || (await response.json() as { ok?: boolean }).ok !== true) throw new Error('Send refused');
    } catch { throw new VerbRefusal('Telegram delivery failed; outcome unknown (no automatic retry)'); }
  } };
}
