import { issueInCooperativeScope } from '../task/cooperative-ownership.js';
import { writePrStateLabel } from './state-label.js';
import { githubNumberSchema } from '../model/github-number.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';
import { githubGraphqlRequest } from '../github/graphql.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import type { ReadinessConfig } from './observation.js';

const page = { pageInfo: z.object({ hasNextPage: z.boolean().refine(value => !value, 'GraphQL label refresh exceeds the PR or label page limit; narrow the repository before retrying') }) };
const schema = z.object({ repository: z.object({ label: z.object({ id: z.string() }).nullable(), pullRequests: z.object({ ...page, nodes: z.array(z.object({
  id: z.string(), number: githubNumberSchema, baseRefName: z.string(),
  closingIssuesReferences: z.object({ nodes: z.array(z.object({ number: githubNumberSchema, url: z.string(), body: z.string() })) }),
  labels: z.object({ ...page, nodes: z.array(z.object({ id: z.string(), name: z.string() })) }),
})) }) }) });

function publishedReadinessIssue(pull: z.infer<typeof schema>['repository']['pullRequests']['nodes'][number], settings: ReadinessConfig) {
  const { repository } = settings;
  return pull.closingIssuesReferences.nodes.find(issue => {
    if (issue.url.toLowerCase() !== `https://github.com/${repository.toLowerCase()}/issues/${issue.number}`) return false;
    if (settings.policy?.labelPrefix && !issueInCooperativeScope(settings.policy, repository, issue.number)) return false;
    const state = issueProtocolState(settings, { body: issue.body, html_url: issue.url });
    return state?.requests.some(receipt => receipt.publication?.pr === pull.number && receipt.publication.status === 'published') ?? false;
  });
}

/** One bounded bulk query and at most one aliased mutation; no readiness or body publication. */
export function refreshOtherPrStateLabels(settings: ReadinessConfig, delivered: number, base: string) {
  if (!settings.stateLabels) return;
  const [owner, name] = settings.repository.split('/');
  const desired = settings.stateLabels['needs-update'].name;
  const query = `query($owner:String!,$name:String!,$label:String!){repository(owner:$owner,name:$name){label(name:$label){id} pullRequests(first:100,states:OPEN){pageInfo{hasNextPage} nodes{id number baseRefName closingIssuesReferences(first:1){nodes{number url body}} labels(first:10){pageInfo{hasNextPage} nodes{id name}}}}}}`;
  const { repository } = schema.parse(githubGraphqlRequest(query, { owner: owner!, name: name!, label: desired }));
  const managed = new Set(Object.values(settings.stateLabels).map(label => label.name));
  const mutations: string[] = [];
  for (const pull of repository.pullRequests.nodes) {
    if (pull.number === delivered || pull.baseRefName !== base) continue;
    const issue = publishedReadinessIssue(pull, settings);
    if (!issue) continue;
    if (settings.policy?.labelPrefix) {
      const label = settings.stateLabels['needs-update'];
      writePrStateLabel({ ...settings, installation: settings.installation, issue: issue.number }, pull.number, { ...label, drift: true, labels: [] });
      continue;
    }
    // Delivery creates a new base commit absent from every other PR head at that
    // instant, even with clean or unknown mergeability. Each PR's next own
    // publication recomputes exact readiness; here only base labels are invalidated.
    const labels = pull.labels.nodes;
    const mutation = (operation: 'add' | 'remove', labelIds: string[]) => {
      const input = `{labelableId:${JSON.stringify(pull.id)},labelIds:${JSON.stringify(labelIds)}}`;
      mutations.push(`${operation}${pull.number}:${operation}Labels${operation === 'add' ? 'To' : 'From'}Labelable(input:${input}){clientMutationId}`);
    };
    if (!labels.some(label => label.name === desired)) {
    if (!repository.label) throw new VerbRefusal(`Missing configured label ${desired}; fix: gh label create ${JSON.stringify(desired)} --repo ${settings.repository} --color ${settings.stateLabels['needs-update'].color} --force; bootstrap all labels with i247 config labels --config <config> --role <coordinator> --session <bound-session>`);
      mutation('add', [repository.label.id]);
    }
    const remove = labels.filter(label => managed.has(label.name) && label.name !== desired).map(label => label.id);
    if (remove.length) mutation('remove', remove);
  }
  if (mutations.length) githubGraphqlRequest(`mutation{${mutations.join(' ')}}`, {});
}
