import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requirementsText } from '../cli/markdown-source.js';
import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { github } from '../pr/pr-observation.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { admissionRefusal } from '../task/task-state.js';
import { managementKey, recordWorkflowAssignment } from './management-state.js';

const issueSchema = z.object({
  number: z.int().positive(), state: z.enum(['open', 'closed']), body: z.string(),
  html_url: z.url(), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional(),
});

export async function assignWorkflowTask(configPath: string, issue: number) {
  const config = loadConfig(configPath);
  const contract = config.githubReadiness;
  if (!contract || config.t3?.management?.params.issue !== issue) {
    throw new VerbRefusal('Workflow issue is not selected by this installation.');
  }
  return recordWorkflowAssignment(config, managementKey(configPath), issue, () => {
    const task = issueSchema.parse(github(`repos/${contract.repository}/issues/${issue}`));
    const driver = taskFieldsDriver(config);
    driver.assertIdentity(contract.repository, issue, { number: task.number, url: task.html_url });
    if (task.state !== 'open' || task.pull_request !== undefined) throw new VerbRefusal('Only an open GitHub issue may be assigned.');
    const refusal = admissionRefusal(task.labels.map(label => label.name), config.policy);
    if (refusal) throw new VerbRefusal(refusal);
    if (readStoredBodyState(task.body, task.html_url)?.assignment?.active) {
      throw new VerbRefusal('The GitHub issue already has an active assignment.');
    }
    driver.requireDependencies(driver.readIssue(contract.repository, issue));
    return createHash('sha256').update(requirementsText(task.body, contract.taskSections)).digest('hex');
  });
}
