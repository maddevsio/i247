import { dirname, join } from 'node:path';
import { releaseSha } from '../runtime/loaded-runtime.js';
import type { observeUpdateSchedules } from './schedule-update-observation.js';

type Snapshot = ReturnType<typeof observeUpdateSchedules>;
type Observed = Extract<Snapshot, { state: 'observed' }>;
type Row = Observed['schedules'][number];
type Finding = { component: string; state: 'action' | 'pending' | 'unavailable' | 'healthy'; evidence: string; next?: string };

function loopFinding(loop: Observed['loop'], root: string, sha: string): Finding {
  const component = 'i247 schedule loop';
  const observed = loop.observation;
  if (!observed?.sha) {
    if (loop.state === 'missing')
      return { component, state: 'action', evidence: 'Enabled built-in schedules have no running loop.',
        next: 'Start the existing scheduler service through the stable launcher, then check i247 schedule status.' };
    return { component, state: 'unavailable', evidence: 'The running loop SHA could not be verified.',
      next: 'Check the scheduler service. For a pre-fix loop, restart it once through the stable launcher, then check i247 schedule status.' };
  }
  const evidence = `PID ${observed.pid} loaded ${observed.sha}`;
  if (observed.sha !== sha) {
    if (observed.stableLauncher && observed.runtimeRoot === root)
      return { component, state: 'pending', evidence: `${evidence}; the loop will exit at a pass boundary.`,
        next: 'Check for the replacement after the next tick. If no supervisor restarts it, restart the existing scheduler service through the stable launcher.' };
    return { component, state: 'action', evidence: `${evidence}; this invocation has no verified automatic handover to the selected runtime.`,
      next: 'Restart the existing loop through the selected runtime’s stable launcher and check i247 schedule status.' };
  }
  if (observed.firstSuccess && !observed.failure && loop.state === 'owned')
    return { component, state: 'healthy', evidence: `${evidence}; first successful pass at ${observed.firstSuccess}.` };
  return { component, state: 'pending', evidence: observed.failure
    ? `${evidence}; last pass failed: ${observed.failure.reason}` : `${evidence}; successful pass pending.`,
    next: 'Check i247 schedule status after the next tick for a successful pass.' };
}

function externalFinding(row: Row, root: string, sha: string): Finding {
  const component = `Schedule ${row.id} (${row.backend})`;
  const invocation = row.current?.invocation;
  if (invocation?.launcher === join(root, 'bin/i247')) {
    if (row.status === 'active' && invocation.lastAttemptSha === sha && row.current?.lastAttempt?.result === 'success')
      return { component, state: 'healthy', evidence: `Stable launcher completed a pass on ${sha} at ${row.current.lastAttempt.at}.` };
    return { component, state: 'pending', evidence: 'Observed invocation uses the stable launcher.',
      next: 'After the next invocation, verify its running SHA and successful pass.' };
  }
  const pinned = invocation?.launcher && releaseSha(dirname(dirname(invocation.launcher)));
  if (pinned && pinned !== sha)
    return { component, state: 'action', evidence: `Observed invocation is pinned to ${invocation.launcher} (${pinned}).`,
      next: 'Update the existing timer to call the stable launcher, then verify its next invocation.' };
  return { component, state: 'unavailable', evidence: `A stable launcher or a current-runtime pass could not be confirmed. ${row.reason}`,
    next: 'Inspect the timer launch command and its latest pass receipt.' };
}

function settingsFinding(row: Row, before?: Row): Finding[] {
  const active = row.current?.acceptedRevision;
  if (!active) return [];
  const previous = before?.current?.acceptedRevision;
  const change = previous && active !== previous ? `Observed active settings changed from ${previous} to ${active}.` : '';
  const component = `Schedule ${row.id} settings`;
  if (active === row.expectedRevision)
    return change ? [{ component, state: 'healthy', evidence: `${change} The active revision matches the selected configuration.` }] : [];
  const evidence = [change, `Observed settings revision ${active} differs from selected settings ${row.expectedRevision}.`].filter(Boolean).join(' ');
  return [{ component, state: 'pending', evidence,
    next: 'Check which settings the next pass adopts. Escalate if resolving the discrepancy requires an owner decision.' }];
}

export function scheduleUpdateFindings(before: Snapshot, after: Snapshot, root: string, sha: string) {
  const findings: Finding[] = [];
  if (after.state === 'unavailable') {
    findings.push({ component: 'Schedules', state: 'unavailable', evidence: after.reason,
        next: 'Check i247 schedule status for the selected configuration.' });
  } else {
    const pending = after.schedules.filter(row => row.expected !== 'completed' && row.expected !== 'stopped');
    if (after.loop.observation || pending.some(row => row.backend === 'i247' && !row.historicalInvocation)) findings.push(loopFinding(after.loop, root, sha));
    for (const row of pending) {
      if (row.backend !== 'i247' || row.historicalInvocation) findings.push(externalFinding(row, root, sha));
      const previous = before.state === 'observed' ? before.schedules.find(value => value.id === row.id) : undefined;
      findings.push(...settingsFinding(row, previous));
    }
  }
  return { before, after, findings };
}

export function renderUpdateFindings(summary: ReturnType<typeof scheduleUpdateFindings>) {
  const { before, findings } = summary;
  const previous = before.state === 'unavailable' ? [`Before activation · schedules unavailable · ${before.reason}`]
    : [`Before activation · ${before.schedules.length} enabled schedules`,
      ...(before.loop.observation ? [`i247 schedule loop · running SHA ${before.loop.observation.sha ?? 'unknown'} · PID ${before.loop.observation.pid}`] : []),
      ...before.schedules.map(row => `${row.id} (${row.backend}) · ${row.lastAttempt ? `last recorded pass ${row.lastAttempt.result} at ${row.lastAttempt.at}` : 'last pass unavailable'}`)];
  return [...previous, 'Post-update findings',
    ...findings.map(row => `${row.state} · ${row.component} · ${row.evidence}${row.next ? ` ${row.next}` : ''}`),
    ...(findings.some(row => row.next) ? ['Perform authorized follow-up, verify the result and report it to the owner. Ask for owner input when a decision or permission is needed.'] : []),
  ];
}
