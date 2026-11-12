import { prIntegration } from './pr-integration.js';
import { githubExec } from './github-process.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';

type Row = { id: string; verdict: string; requiredForDelivery: boolean };

/** Reuse the resolved exact-head outcomes, including independently approved carry-over. */
export function prStateLabel(config: ReadinessConfig, facts: PrObservation, rows: Row[]) {
  if (!config.stateLabels) return undefined;
  const sources = (source: string) => rows.filter(row => config.outcomes.some(outcome => outcome.id === row.id && outcome.source === source));
  const passed = (items: Row[]) => items.every(row => row.verdict === 'passed');
  const integration = prIntegration(facts.pull, facts.behind);
  const decisions = [...sources('review'), ...sources('decision')];
  let state: keyof typeof config.stateLabels = 'in-progress';
  if (!facts.pull.draft) {
    if (decisions.some(row => row.verdict === 'failed' || row.verdict === 'blocked')) state = 'changes-requested';
    else if (passed(sources('result'))) {
      if (passed(decisions) && integration?.next.startsWith('merge origin/')) state = 'needs-update';
      else if (passed(sources('ci'))) {
        state = !passed(sources('review')) ? 'in-review' : !passed(sources('decision')) ? 'in-acceptance'
          : passed(rows.filter(row => row.requiredForDelivery)) && !integration ? 'ready-to-deliver' : 'in-progress';
      }
    }
  }
  const desired = config.stateLabels[state];
  const managed = new Set(Object.values(config.stateLabels).map(label => label.name));
  const observed = facts.pull.labels.map(label => label.name);
  const current = observed.filter(name => managed.has(name));
  return { state, ...desired, current, drift: current.length !== 1 || current[0] !== desired.name,
    labels: [...observed.filter(name => !managed.has(name)), desired.name],
    fix: `make pr-status-update PROJECT=<project> ROLE=<body-writer-role> SESSION=<bound-session> PR=${facts.pull.number} ISSUE=${config.issue}` };
}

/** One label write using already observed labels; first-use creation has no existence read. */
export function writePrStateLabel(config: ReadinessConfig, pr: number, label: ReturnType<typeof prStateLabel>) {
  if (!label?.drift) return;
  const send = (endpoint: string, method: string, payload: unknown) => githubExec('gh', ['api', endpoint, '--method', method, '--input', '-'], {
    encoding: 'utf8', input: JSON.stringify(payload), timeout: 30000, maxBuffer: 1048576,
  });
  const write = () => send(`repos/${config.repository}/issues/${pr}/labels`, 'PUT', { labels: label.labels });
  try { write(); }
  catch (error) {
    if (!/Validation Failed/.test(String((error as { stderr?: unknown }).stderr))) throw error;
    send(`repos/${config.repository}/labels`, 'POST', { name: label.name, color: label.color });
    write();
  }
}
