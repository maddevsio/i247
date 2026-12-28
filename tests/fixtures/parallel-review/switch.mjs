import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const { readTrackedConfig } = await import(pathToFileURL(resolve('dist/config/tracked-config.js')).href);
const { readWorkflow } = await import(pathToFileURL(resolve('dist/config/workflow.js')).href);
const { readinessForIssue } = await import(pathToFileURL(resolve('dist/pr/observation.js')).href);
const { requireEarlierDecisions } = await import(pathToFileURL(resolve('dist/publication/decisions.js')).href);
const { bodyStateSchema, currentDecision } = await import(pathToFileURL(resolve('dist/publication/github-body.js')).href);
const { ciSnapshot } = await import(pathToFileURL(resolve('dist/ci/ci.js')).href);
const { verifyDeliveryFreshness } = await import(pathToFileURL(resolve('dist/delivery/freshness.js')).href);
const root = process.cwd();
const issue = 8;
const sha = 'a'.repeat(40);
const requirements = { algorithm: 'sha256', hash: 'b'.repeat(64) };
const issueUrl = 'https://github.com/maddevsio/i247/issues/8';
const prUrl = 'https://github.com/maddevsio/i247/pull/17';
const at = '2026-11-13T06:43:34.785Z';
const assignment = { id: 'owned-work', owner: 'worker', role: 'implementer', sessionId: 'builder', workCycle: 1, scope: ['SCOPE'], reference: issueUrl, at, active: true };
const published = id => ({ id, digest: 'c'.repeat(64), publication: { pr: 17, sha, workCycle: 1, status: 'published', error: null } });
const progress = {
  sha, requirementsHash: requirements.hash, assignmentId: assignment.id, role: assignment.role, sessionId: assignment.sessionId,
  workCycle: assignment.workCycle, operationId: 'result-17', reason: 'Published result on the pull request', next: 'Review', trigger: 'Candidate', at,
  evidence: [prUrl], slices: [], outcomes: [{ id: 'SCOPE', verdict: 'passed', evidence: [prUrl] }],
};
const state = bodyStateSchema.parse({
  schemaVersion: 1, version: 3, issue: issueUrl, updatedAt: at, requirements, assignment, binding: null, progress,
  decisionAssignments: [], decisions: [], requirementsHistory: [], requests: [published(progress.operationId)],
  legacy: { disposition: 'historical-provenance-only', references: [] },
});
const reviewer = { ...assignment, id: 'review-assignment', owner: 'reviewer-8', role: 'reviewer', sessionId: 'reviewer', scope: ['REVIEW'] };
const review = {
  id: 'review-17', assignmentId: reviewer.id, role: reviewer.role, sessionId: reviewer.sessionId, purpose: 'review', scope: reviewer.scope,
  pr: 17, sha, requirementsHash: requirements.hash, workCycle: 1, verdict: 'passed', at, revokedAt: null,
  evidence: [prUrl + '#issuecomment-5008'], reason: 'Decision evidence on the pull request',
};
const reviewed = bodyStateSchema.parse({ ...state, decisionAssignments: [reviewer], decisions: [review], requests: [...state.requests, published(review.id)] });
const configPath = join(process.env.I247_SWITCH_DIRECTORY, 'config.json');
const initial = readTrackedConfig(root+'/i247.yaml');
initial.githubReadiness.taskDefaults.outcomes = [
  {id:'SCOPE',meaning:'Implementation',source:'result',next:'Implement',requiredForDelivery:true},
  {id:'CI',meaning:'Exact CI',source:'ci',next:'Check',requiredForDelivery:true},
  {id:'REVIEW',meaning:'Review',source:'review',next:'Review',requiredForDelivery:true}];
initial.githubReadiness.decisions.review.criterion = 'REVIEW';
initial.workflow.stages.implementation.criteria = ['SCOPE'];
initial.workflow.stages.ci.criteria = ['CI'];
initial.workflow.stages.delivery.requires = ['SCOPE', 'CI', 'REVIEW'];
// Use the simulated repository’s default branch regardless of the host project’s delivery target.
delete initial.delivery.targetBranch;
initial.delivery.freshness = 'head-contains-base';
initial.root = root;
function configured(value) {
  if (value === undefined) delete initial.workflow.stages.review.requires; else initial.workflow.stages.review.requires = value ? ['SCOPE'] : ['SCOPE', 'CI'];
  const { githubIdentity, githubReadiness, ...fileConfig } = initial;
  writeFileSync(configPath, JSON.stringify({ ...fileConfig, github: { identity: githubIdentity, readiness: githubReadiness } }));
  const config = readTrackedConfig(configPath);
  return readinessForIssue({...config.githubReadiness,delivery:config.delivery,workflow:readWorkflow(config,config)},issue);
}
function entry(config, data) {return requireEarlierDecisions(config,data,'review',sha)}
const modePath = join(process.env.I247_SWITCH_DIRECTORY, 'ci-mode');
writeFileSync(modePath, 'pending');
const sequential = configured(undefined);
const pending = ciSnapshot(sequential,{sha,pr:'17',allowPreviousBase:true});
assert.equal(pending.status,'pending', JSON.stringify(pending));
assert.throws(()=>entry(sequential,state),/green CI/);
const parallel = configured(true);
assert.doesNotThrow(()=>entry(parallel,state));
const delivery = config => verifyDeliveryFreshness({...config,delivery:{...config.delivery,freshness:'merge-result'}},17,sha);
function checkDelivery(config) {
  for (const mode of ['pending', 'green', 'stale', 'failed']) {
    writeFileSync(modePath, mode);
    if (mode === 'green') assert.equal(delivery(config)?.base, 'b'.repeat(40));
    else assert.throws(()=>delivery(config),/merge-result CI required/);
  }
}
checkDelivery(parallel);
writeFileSync(modePath, 'pending');
assert.equal(currentDecision(reviewed,'review','REVIEW',sha,['reviewer'])?.verdict,'passed');
const saved = JSON.stringify(reviewed);
const rollback = configured(false);
assert.throws(()=>entry(rollback,state),/green CI/);
checkDelivery(rollback);
assert.equal(currentDecision(reviewed,'review','REVIEW',sha,['reviewer'])?.verdict,'passed');
assert.equal(currentDecision(reviewed,'review','REVIEW','b'.repeat(40),['reviewer']),null);
assert.equal(JSON.stringify(reviewed),saved);
console.log('PASS: same loaded installed runtime code: default sequential -> parallel -> config rollback; exact-head CI pending; fixture-published review receipt retained and stale-head approval rejected.');
