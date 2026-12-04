import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { compactCommands } from '../cli/command-storage.js';
import { bodyStateSchema, type BodyState } from './github-body.js';
import { observedRequirements } from './github-requirements.js';

const installation = new AsyncLocalStorage<FactoryConfig>();
const resultOnPull = 'Published result on the pull request';
const decisionOnPull = 'Decision evidence on the pull request';
const json = z.json();
const fieldsSchema = z.record(z.string(), json);
const decisionsSchema = z.array(z.looseObject({ reason: z.string().optional() }));
const progressSchema = z.looseObject({ reason: z.string().optional(), outcomes: z.array(z.looseObject({ summary: z.string().optional() })).optional() });
const versionSchema = z.object({ version: z.int().positive() });

export function withIssueInstallation<T>(config: FactoryConfig | undefined, operation: () => T): T {
  return config ? installation.run(config, operation) : operation();
}

function issueStore(config = installation.getStore()) {
  if (!config?.githubReadiness) throw new VerbRefusal('Issue state requires the configured installation');
  return coreStore(config);
}

function issueKey(url: string, config = installation.getStore()) {
  const key = repositoryAlias(url).toLowerCase();
  if (!config?.githubReadiness || !key.startsWith(`https://github.com/${repositoryAlias(config.githubReadiness.repository).toLowerCase()}/issues/`) || !/\/issues\/[1-9]\d*$/.test(key)) {
    throw new VerbRefusal('Issue identity does not belong to the configured installation');
  }
  return key;
}

export function readIssueFacts(issue: { html_url: string; body: string | null }, taskSections?: string[], fallback?: FactoryConfig) {
  const config = installation.getStore() ?? fallback;
  if (!config?.githubReadiness) return null;
  const state = issueStore(config).read();
  const stored = state?.issueFacts?.[issueKey(issue.html_url, config)];
  if (!stored) return null;
  const fields = fieldsSchema.parse(stored);
  const progress = progressFields(fields.progress);
  const decisions = decisionsSchema.parse(fields.decisions).map(entry => ({ reason: decisionOnPull, ...entry }));
  const facts = bodyStateSchema.parse({ ...fields, progress, decisions, issue: issue.html_url, schemaVersion: 1,
    legacy: { disposition: 'historical-provenance-only', references: [] } });
  const observed = observedRequirements(issue.body ?? '', taskSections);
  if (observed?.hash === facts.requirements.hash) facts.requirements.snapshot = observed.snapshot;
  return facts;
}

function progressFields(stored: unknown) {
  if (stored === null) return null;
  const progress = progressSchema.parse(stored);
  return { reason: resultOnPull, ...progress, outcomes: progress.outcomes?.map(entry => ({ summary: resultOnPull, ...entry })) };
}

/** Commit only the current task facts. Requirements prose is observed directly from GitHub. */
export function saveIssueFacts(facts: BodyState, expectedVersion: number, fallback?: FactoryConfig) {
  const config = installation.getStore() ?? fallback;
  const issue = issueKey(facts.issue, config);
  issueStore(config).update((state, save) => {
    if (state?.lifecycle !== 'initialized') throw new VerbRefusal('Initialize or recover the configured issue state installation before publication');
    const current = state.issueFacts?.[issue];
    const version = current ? versionSchema.parse(current).version : 0;
    if (version !== expectedVersion) throw new VerbRefusal('Issue facts changed before persistence; inspect and explicitly retry');
    const next = currentFacts(facts);
    (state.issueFacts ??= {})[issue] = json.parse(JSON.parse(JSON.stringify(next)));
    save(state);
  });
}

function withoutProse({ algorithm, hash, editId }: BodyState['requirements']) {
  return { algorithm, hash, editId };
}

function currentFacts(facts: BodyState) {
  const compact = structuredClone(facts);
  compactCommands(compact);
  const { version, updatedAt, requirements, assignment, binding, execution, assignmentHistory,
    decisionAssignments, decisions, progress, requests, requirementsHistory, deliveryVerification, delivery, triage, taskFields } = compact;
  return { version, updatedAt, requirements: withoutProse(requirements), assignment, binding, execution,
    assignmentHistory: assignmentHistory?.map(entry => ({ ...entry, progress: null, execution: undefined })),
    decisionAssignments, decisions: decisions.map(entry => decisionFacts(entry, requests)), progress: resultFacts(progress, requests), requests,
    requirementsHistory: requirementsHistory.slice(-1).map(entry => ({ ...entry, requirements: withoutProse(entry.requirements) })),
    deliveryVerification, delivery, triage, taskFields };
}

function resultFacts(progress: BodyState['progress'], requests: BodyState['requests']) {
  if (!progress) return null;
  const receipt = requests.find(item => item.id === progress.operationId);
  if (receipt?.publication?.status !== 'published' || receipt.command?.exit !== 0) return progress;
  const { reason, outcomes, ...identity } = progress;
  return { ...identity, notes: undefined, reason: undefined, outcomes: outcomes?.map(item => item.summary === reason ? { ...item, summary: undefined } : item) };
}

function decisionFacts(decision: BodyState['decisions'][number], requests: BodyState['requests']) {
  if (!requests.some(item => item.id === `comment-${decision.id}` && item.command?.exit === 0)) return decision;
  return { ...decision, reason: undefined };
}

export function issueCreation(config: FactoryConfig, requestId: string) {
  return issueStore(config).read()?.issueCreations?.[requestId];
}

export function saveIssueCreation(config: FactoryConfig, requestId: string, number: number | null) {
  issueStore(config).update((state, save) => {
    if (state?.lifecycle !== 'initialized') throw new VerbRefusal('Initialize or recover the configured issue state installation before creation');
    const creations = state.issueCreations ??= {};
    const existing = creations[requestId];
    if (existing && (number === null || existing.issue !== null)) throw new VerbRefusal('Issue creation already attempted; inspect the original request before retrying');
    creations[requestId] = { issue: number };
    save(state);
  });
}
