import type { IssueReadiness } from '../model/readiness.js';
import type { FactoryConfig } from './config.js';
import type { Workflow } from './workflow.js';
import type { Policy } from './policy.js';

export type ProjectReadiness = NonNullable<FactoryConfig['githubReadiness']> & { installation?: FactoryConfig; tasks?: FactoryConfig['tasks']; priorities?: FactoryConfig['priorities']; root?: string; invocationConfigPath?: string | null; workflow?: Workflow; policy?: Policy; stalled?: FactoryConfig['tasks']['stall'] };
export type ReadinessConfig = IssueReadiness<ProjectReadiness>;
