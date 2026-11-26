import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SendDriver } from '../schedules/schedule-driver.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { humanDigest } from './human-digest.js';
import { taskStartedTelegram, workflowNotificationText } from './workflow-event.js';

const homePrefix = '~/';
const telegramRequestTimeoutMs = 30_000;

type Reference = { env: string } | { file: string };
type Channel = ({ tokenEnv: string } | { tokenFile: string }) & ({ chatIdEnv: string } | { chatIdFile: string }) & {
  format?: 'compact' | 'human'; timezone?: string;
};

type FailureStage = 'credential-reference' | 'chat-reference' | 'render' | 'network' | 'http' | 'response';

/** Only code-owned metadata crosses the scheduler boundary; never retain the underlying error. */
export class TelegramDeliveryFailure extends VerbRefusal {
  constructor(stage: FailureStage, payloadLength?: number, status?: number) {
    super(`Telegram delivery failed; outcome unknown (no automatic retry); stage=${stage}; status=${status ?? 'unknown'}; payloadLength=${payloadLength ?? 'unknown'}`);
  }
}

function readReference(reference: Reference) {
  if ('env' in reference) {
    const value = process.env[reference.env];
    if (!value) throw new Error('Missing reference');
    return value;
  }
  const path = reference.file.startsWith(homePrefix) ? join(homedir(), reference.file.slice(homePrefix.length)) : reference.file;
  const value = readFileSync(path, 'utf8').trim();
  if (!value) throw new Error('Empty reference');
  return value;
}

/** No retries. Never propagate URLs, response bodies or transport errors containing secrets. */
export function telegramDriver(channel: Channel, http: typeof fetch = fetch, language = 'en', repository?: string): SendDriver {
  const format = (message: Parameters<SendDriver['send']>[0]) => {
    if (message.event?.type === 'task-started') return taskStartedTelegram(message.event, repository);
    const rendered = message.event ? { ...message, message: workflowNotificationText(message.event) } : message;
    return channel.format === 'compact' ? rendered.message : humanDigest(rendered, language, channel.timezone);
  };
  return { format, async send(message) {
    let stage: FailureStage = 'credential-reference';
    let payloadLength: number | undefined;
    let status: number | undefined;
    try {
      const token = readReference('tokenEnv' in channel ? { env: channel.tokenEnv } : { file: channel.tokenFile });
      stage = 'chat-reference';
      const target = readReference('chatIdEnv' in channel ? { env: channel.chatIdEnv } : { file: channel.chatIdFile });
      stage = 'render';
      const text = format(message);
      // Rendered text length in UTF-16 code units, excluding credential/chat/body contents.
      payloadLength = text.length;
      const body = JSON.stringify({ chat_id: target, text, ...(channel.format === 'compact' && message.event?.type !== 'task-started' ? {} : { parse_mode: 'HTML' }) });
      stage = 'network';
      const response = await http(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(telegramRequestTimeoutMs),
      });
      status = response.status;
      stage = 'http';
      if (!response.ok) throw new Error('HTTP refused');
      stage = 'response';
      if ((await response.json() as { ok?: boolean }).ok !== true) throw new Error('Response refused');
    } catch { throw new TelegramDeliveryFailure(stage, payloadLength, status); }
  } };
}
