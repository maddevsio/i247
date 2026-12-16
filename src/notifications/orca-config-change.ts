import { orcaExecutable } from '../ade/caller.js';
import { observeOrcaChat, sendOrcaChat } from '../ade/orca-messaging.js';
import { applicationReport, renderApplication } from '../config/application.js';
import type { applicationStore } from '../config/application-store.js';
import type { ApplicationState } from '../config/state/application-schema.js';

type Store = ReturnType<typeof applicationStore>;

export function claimOrcaNotice(project: string, state: ApplicationState, save: (state: ApplicationState) => void) {
  const notice = state.orcaNotice;
  if (!notice || notice.admission !== 'pending') return;
  const cli = orcaExecutable(process.env);
  if (!cli) return;
  // Hold the application lock through admission so a concurrent apply cannot supersede the send.
  const message = renderApplication(applicationReport(project, state));
  notice.admission = 'unknown';
  notice.turn = 'unknown';
  save(state);
  const sent = sendOrcaChat(cli, notice.recipient.sessionId, message);
  Object.assign(notice, sent);
  if (sent.requestId && sent.admission !== 'refused') notice.turn = 'pending';
  save(state);
}

export function observeOrcaNotice(store: Store, state: ApplicationState) {
  const notice = state.orcaNotice;
  if (!notice?.requestId || notice.turn !== 'pending' || notice.admission === 'refused') return state;
  const cli = orcaExecutable(process.env);
  if (!cli) return state;
  const outcome = observeOrcaChat(cli, { ...notice, requestId: notice.requestId });
  return store.update((current, save) => {
    if (!current) return state;
    const matched = current.orcaNotice?.id === notice.id ? current.orcaNotice :
      current.supersededNotices?.find(item => item.id === notice.id);
    if (matched?.turn === 'pending') {
      Object.assign(matched, outcome);
      save(current);
    }
    return current;
  });
}
