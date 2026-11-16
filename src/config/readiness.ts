import type { IssueReadiness } from '../model/readiness.js';
import type { FactoryConfig } from './config.js';
import type { Workflow } from './workflow.js';
import type { Policy } from './policy.js';

export type ProjectReadiness = NonNullable<FactoryConfig['projects'][string]['githubReadiness']> & { tasks?: FactoryConfig['projects'][string]['tasks']; priorities?: FactoryConfig['projects'][string]['priorities']; root?: string; workflow?: Workflow; policy?: Policy; sinking?: FactoryConfig['projects'][string]['tasks']['stall'] };
export type ReadinessConfig = IssueReadiness<ProjectReadiness>;
