import { millisecondsPerHour, millisecondsPerSecond, secondsPerMinute } from '../model/time-units.js';
import { z } from 'zod';
import { readT3Thread } from '../runtime/t3-thread.js';

/** Configured closed intent names, as rendered by the message-header policy. */
export type MessageIntents = { act: string; ask: string; fyi: string; ack: string; declined: string };

/** Tool-visible publication verbs from the no-duplicate-notices policy. */
const publicationVerbs = ['task-impl', 'review', 'deliver'] as const;
const publicationResult = /\b(publish|published|merge|merged|deliver|delivered|approve|approved)\b/i;
const issueReference = /#([1-9][0-9]*)\b|\/issues\/([1-9][0-9]*)\b/g;
const aliasIssueReference = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-([1-9][0-9]*)(?:-[a-z0-9]+)*$/i;
const header = /^([^·\n]+?)\s*·\s*([a-z]+)\s*:\s*([\s\S]*)$/;
const duplicateWindowMinutes = 5;
const minuteMs = secondsPerMinute * millisecondsPerSecond;
const duplicateWindowMs = duplicateWindowMinutes * minuteMs;

const messageSchema = z.object({ role: z.string(), text: z.string(), at: z.iso.datetime().optional() });
const activitySchema = z.object({ thread: z.object({ threadId: z.string() }), messages: z.array(messageSchema) });
type Message = z.infer<typeof messageSchema>;
type Header = { body: string; intent: string | null; alias: string | null };
type Publication = { issue: number; verb: string; text: string };

function issuesIn(text: string) {
  const found = new Set<number>();
  for (const match of text.matchAll(issueReference)) found.add(Number(match[1] ?? match[2]));
  return [...found];
}

function aliasIssue(alias: string) {
  const value = aliasIssueReference.exec(alias)?.[1];
  return value === undefined ? undefined : Number(value);
}

function senderIssue(text: string) {
  const sender = /^([^\s:]+):/.exec(text)?.[1];
  return sender === undefined ? undefined : aliasIssue(sender);
}

function publicationVerb(text: string) {
  return publicationVerbs.find(verb => new RegExp(`\\b${verb}\\b`, 'i').test(text)) ?? null;
}

function parsedHeader(text: string, intents: MessageIntents): Header {
  const match = header.exec(text);
  if (!match) return { body: text, intent: null, alias: null };
  const intent = Object.values(intents).includes(match[2]) ? match[2] : null;
  return { body: match[3], intent, alias: match[1].trim() };
}

function recent(source: number | null | undefined, at: string | undefined) {
  if (source === undefined) return false;
  if (source === null || at === undefined) return true;
  const time = Date.parse(at);
  return time >= source && time - source <= duplicateWindowMs;
}

function duplicateFyi(message: Message, header: Header, publications: Map<string, number | null>) {
  const issues = issuesIn(header.body);
  const fromAlias = aliasIssue(header.alias!);
  if (!issues.length && fromAlias !== undefined) issues.push(fromAlias);
  const verbs = publicationVerbs.filter(verb => new RegExp(`\\b${verb}\\b`, 'i').test(header.body));
  for (const issue of issues) {
    for (const verb of verbs) {
      if (recent(publications.get(`${issue}:${verb}`), message.at)) return { issue, verb, text: message.text };
    }
  }
  return undefined;
}

function recordPublication(message: Message, header: Header, publications: Map<string, number | null>) {
  const verb = publicationVerb(header.body);
  if (!verb || !publicationResult.test(header.body)) return;
  const identity = header.alias === null ? senderIssue(message.text) : aliasIssue(header.alias);
  const issue = identity ?? issuesIn(header.body)[0];
  if (issue !== undefined) publications.set(`${issue}:${verb}`, message.at === undefined ? null : Date.parse(message.at));
}

/** Inbound coordinator messages by configured intent and duplicate fyi notices. */
export function messageLoad(value: unknown, intents: MessageIntents) {
  const activity = activitySchema.parse(value);
  const inbound = activity.messages.filter(message => message.role === 'user');
  const timestamped = inbound.length > 0 && inbound.every(message => message.at !== undefined);
  const until = Date.now();
  const since = timestamped ? until - millisecondsPerHour : null;
  const sample = timestamped
    ? inbound.filter(message => Date.parse(message.at!) >= since! && Date.parse(message.at!) <= until)
    : inbound;
  const byIntent: Record<string, number> = Object.fromEntries(
    [intents.act, intents.ask, intents.fyi, intents.ack, intents.declined].map(intent => [intent, 0]));
  const publications = new Map<string, number | null>();
  const duplicateFyis: Publication[] = [];
  let noIntent = 0;
  for (const message of sample) {
    const header = parsedHeader(message.text, intents);
    if (header.intent) byIntent[header.intent]++; else noIntent++;
    if (header.intent === intents.fyi) {
      const duplicate = duplicateFyi(message, header, publications);
      if (duplicate) duplicateFyis.push(duplicate);
      continue;
    }
    recordPublication(message, header, publications);
  }
  return {
    source: activity.thread.threadId,
    window: timestamped ? 'last hour' : 'latest 100 messages',
    ...(timestamped ? { since: new Date(since!).toISOString(), until: new Date(until).toISOString() } : {}),
    sampledMessages: activity.messages.length,
    inbound: sample.length,
    byIntent,
    noIntent,
    duplicateFyi: duplicateFyis.length,
    duplicateFyis,
    perHour: timestamped ? sample.length : null,
    reason: timestamped
      ? 'Message timestamps observed; perHour counts inbound messages in the last hour and duplicate fyi uses a five-minute window.'
      : 'T3 CLI omits message timestamps; perHour stays unknown and duplicate fyi uses sampled transcript order.',
  };
}

/** Read a bounded T3 thread sample; missing settings stay unknown. */
export function messageLoadIncoming(cli: string | string[] | undefined, thread: string | undefined, intents: MessageIntents) {
  const unknown = { source: thread ?? null, window: null, sampledMessages: null, inbound: null,
    byIntent: null, noIntent: null, duplicateFyi: null, duplicateFyis: null, perHour: null };
  if (!cli || !thread) return { ...unknown, reason: 'Configure scheduling.command and observe/register the actual audience with state bind; missing or stale runtime bindings remain unresolved.' };
  try {
    const value = activitySchema.parse(readT3Thread(cli, thread));
    if (value.thread.threadId !== thread) return { ...unknown, reason: 'T3 CLI returned a different thread; no message load inferred.' };
    return messageLoad(value, intents);
  } catch {
    return { ...unknown, reason: 'T3 CLI activity unavailable or malformed; no message load inferred.' };
  }
}
