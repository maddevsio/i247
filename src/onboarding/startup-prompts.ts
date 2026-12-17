import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import type { Session } from '../model/session.js';
import { quote } from './process.js';

export function rolePrompts(config: FactoryConfig, installation: string, launcher: string, selector: string,
  role: string, session: Session, peers: Record<string, Session | undefined>, instruction?: string) {
  const briefing = `${launcher} briefing ${selector} --role ${quote(role)}`;
  const state = `${launcher} state status ${selector} --format json`;
  const own = `${role} ${session.backend} ${session.sessionId}`;
  const check = `Use ${state} to verify your own binding (${own}) in installation ${installation}. Resolve ${Object.keys(peers).join(', ') || 'the configured standalone roles'} using the same config. Report their observed backends and session IDs. Report missing or different bindings before taking managed actions.`;
  const firstReceipt = receipt('briefing', [installation, briefing, own]);
  const peerReceipt = receipt('counterparts', [firstReceipt, peers]);
  const report = config.startupReport
    ? `For optional startup report validation after reading the sections, run ${briefing} --session ${quote(session.sessionId)} --check-startup <report.json>.`
    : '';
  const expectedPeers = [
    `After confirming all expected counterparts below, report ${peerReceipt} on its own line. If any counterpart is pending, report the missing binding.`,
    ...Object.entries(peers).map(([id, peer]) => `${id}: ${peer ? `${peer.backend} ${peer.sessionId}` : 'binding pending'}`),
  ];
  const first = [
    `You are ${role} for this i247 installation.`,
    `Run ${briefing} --section startup. Read all required sections. Standalone startup needs no GitHub issue.`,
    check,
    report,
    `Follow the briefing and already authorized startup scope. After reading all required sections and checking your own binding, report ${firstReceipt} on its own line.`,
    ...expectedPeers,
  ].filter(Boolean).join('\n');
  const work = instruction === undefined ? undefined : [
    `Run ${briefing} to refresh your role guidance. ${check}`,
    `Follow that guidance and the approved periodic instruction within these configured permissions: ${config.roles[role].permissions.join(', ')}.`,
    instruction,
  ].join('\n');
  const tickReceipt = work === undefined ? undefined : receipt('tick', [peerReceipt, work]);
  const recurring = work === undefined ? undefined : `${work}\nAfter completing this tick and confirming those bindings, end your response with this exact line: ${tickReceipt}`;
  return { first, firstReceipt, counterpart: [check, ...expectedPeers].join('\n'), peerReceipt, recurring, tickReceipt };
}

function receipt(kind: string, input: unknown) {
  return `i247 ${kind} ${createHash('sha256').update(JSON.stringify(input)).digest('hex')}`;
}

export function hasReceipt(text: string, expected: string) {
  return text.split('\n').some(line => line.trim() === expected);
}
