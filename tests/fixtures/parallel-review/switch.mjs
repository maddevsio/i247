import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const { readTrackedConfig } = await import(pathToFileURL(resolve('dist/config/tracked-config.js')).href);
const { readWorkflow } = await import(pathToFileURL(resolve('dist/config/workflow.js')).href);
const { readinessForIssue } = await import(pathToFileURL(resolve('dist/pr/pr-observation.js')).href);
const { requireEarlierDecisions } = await import(pathToFileURL(resolve('dist/publication/decisions.js')).href);
const { readBodyState, currentDecision } = await import(pathToFileURL(resolve('dist/publication/github-body.js')).href);
const { ciSnapshot } = await import(pathToFileURL(resolve('dist/ci/ci.js')).href);
const { verifyDeliveryFreshness } = await import(pathToFileURL(resolve('dist/delivery/delivery-freshness.js')).href);
const root = process.cwd();
const source = JSON.parse(readFileSync(root+'/tests/fixtures/conformance/fixtures/d/df91bd606ec96d77.json','utf8'));
const state = readBodyState(source,'https://github.com/maddevsio/project-24-7/issues/8');
const scenario = JSON.parse(readFileSync(root+'/tests/fixtures/conformance/scenarios/review/success-main-path.json','utf8'));
const written = scenario.transport.filter(x => x.args?.[1]?.endsWith('/issues/8') && x.args?.includes('PATCH')).map(x => readBodyState(JSON.parse(x.input).body,'https://github.com/maddevsio/project-24-7/issues/8'));
const reviewed = written.find(s => s.decisions.length && s.requests.some(r => r.id === s.decisions[0].id && r.publication?.status === 'published'));
assert.ok(reviewed);
const configPath = join(process.env.I247_SWITCH_DIRECTORY, 'config.json');
const initial = readTrackedConfig(root+'/tests/fixtures/configuration/legacy-i247.yaml');
initial.githubReadiness.taskDefaults.outcomes = [
  {id:'SCOPE',meaning:'Implementation',source:'result',next:'Implement',requiredForDelivery:true},
  {id:'CI',meaning:'Exact CI',source:'ci',next:'Check',requiredForDelivery:true},
  {id:'REVIEW',meaning:'Review',source:'review',next:'Review',requiredForDelivery:true}];
initial.githubReadiness.decisions.review.criterion = 'REVIEW';
initial.workflow.stages.implementation.criteria = ['SCOPE'];
initial.workflow.stages.ci.criteria = ['CI'];
initial.workflow.stages.delivery.requires = ['SCOPE', 'CI', 'REVIEW'];
initial.delivery.freshness = 'head-contains-base';
initial.root = root;
const sha = 'a'.repeat(40), issue = 8;
function configured(value) {
  if (value === undefined) delete initial.workflow.stages.review.requires; else initial.workflow.stages.review.requires = value ? ['SCOPE'] : ['SCOPE', 'CI'];
  writeFileSync(configPath,JSON.stringify(initial));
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
