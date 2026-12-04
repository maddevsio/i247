import { issueProtocolState } from '../publication/github-issue-records.js';
import { firstIncompleteWorkflowStage, workflowStages } from '../config/workflow.js';
import { prIntegration } from './pr-integration.js';
import { z } from 'zod';
import { github } from './pr-observation.js';
import { githubExec } from '../github/github-process.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';

type Row = { id: string; verdict: string; requiredForDelivery: boolean };

/** Reuse the resolved exact-head outcomes, including independently approved carry-over. */
export function prStateLabel(config: ReadinessConfig, facts: PrObservation, rows: Row[]) {
  if (!config.stateLabels) return undefined;
  const sources = (source: string) => rows.filter(row => config.outcomes.some(outcome => outcome.id === row.id && outcome.source === source));
  const passed = (items: Row[]) => items.every(row => row.verdict === 'passed');
  const integration = prIntegration(facts.pull, facts.behind, undefined, config.delivery.freshness);
  const decisions = [...sources('review'), ...sources('decision')];
  let state: keyof typeof config.stateLabels = 'in-progress';
  if (!facts.pull.draft) {
    if (decisions.some(row => row.verdict === 'failed' || row.verdict === 'blocked')) state = 'changes-requested';
    else if (integration?.next.startsWith('merge origin/')) state = 'needs-update';
    else {
      const incomplete = firstIncompleteCriterion(config, rows);
      if (incomplete?.source === 'review') state = 'in-review';
      else if (incomplete?.source === 'decision') state = 'in-acceptance';
      else if (!incomplete && passed(rows.filter(row => row.requiredForDelivery)) && !integration && knownBase(config, facts)) state = 'ready-to-deliver';
    }
  }
  return desiredPrStateLabel(config, facts.pull.number, facts.pull.labels, state);
}

function firstIncompleteCriterion(config: ReadinessConfig, rows: Row[]) {
  const passed = (id: string) => rows.find(row => row.id === id)!.verdict === 'passed';
  return config.workflow ? firstIncompleteWorkflowStage(workflowStages(config.workflow), criterion => passed(criterion.id))?.criterion
    : config.outcomes.find(criterion => !passed(criterion.id));
}

function desiredPrStateLabel(config: ReadinessConfig, pr: number, labels: { name: string }[], state: keyof NonNullable<ReadinessConfig['stateLabels']>) {
  const desired = config.stateLabels![state];
  const managed = new Set(Object.values(config.stateLabels!).map(label => label.name));
  const observed = labels.map(label => label.name);
  const current = observed.filter(name => managed.has(name));
  return { state, ...desired, current, drift: current.length !== 1 || current[0] !== desired.name,
    labels: [...observed.filter(name => !managed.has(name)), desired.name],
    fix: `i247 pr-status-update --config <config> --role <body-writer-role> --session <bound-session> --pr ${pr} --issue ${config.issue}` };
}

/** One label write using already observed labels; first-use creation has no existence read. */
export function writePrStateLabel(config: ReadinessConfig, pr: number, label: Pick<NonNullable<ReturnType<typeof prStateLabel>>, 'drift' | 'name' | 'color' | 'labels'> | undefined) {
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

const issueStateLabelSchema = z.object({ body: z.string(), state: z.string(), labels: z.array(z.object({ name: z.string() })) });

/** Canonical ownership is persisted first; retries repair labels and verify readback. */
export function syncIssueStateLabel(settings: ReadinessConfig) {
  const label = settings.issueStateLabels?.['in-progress'];
  if (!label) return;
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
  const issue = issueStateLabelSchema.parse(github(endpoint));
  const active = issue.state === 'open' && issueProtocolState(settings, { ...issue, html_url: `https://github.com/${settings.repository}/issues/${settings.issue}` })?.assignment?.active === true;
  const names = issue.labels.map(item => item.name);
  const labels = names.filter(name => name !== label.name);
  if (active) labels.push(label.name);
  const drift = names.includes(label.name) !== active;
  writePrStateLabel(settings, settings.issue, { ...label, labels, drift });
  if (drift && issueStateLabelSchema.parse(github(endpoint)).labels.some(item => item.name === label.name) !== active) {
    throw new Error('Issue state label readback mismatch; retry the same command');
  }
}

function knownBase(config: ReadinessConfig, facts: PrObservation) {
  return config.delivery.freshness !== 'head-contains-base' || facts.behind !== null;
}
