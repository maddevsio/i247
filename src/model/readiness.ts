import type { FactoryConfig } from '../config/config.js';
import type { Workflow } from '../config/workflow.js';
import type { Policy } from '../config/policy.js';

export type ProjectReadiness = NonNullable<FactoryConfig['projects'][string]['githubReadiness']> & { root?: string; workflow?: Workflow; policy?: Policy; sinking?: FactoryConfig['projects'][string]['sinking'] };
export type ReadinessConfig = ProjectReadiness & NonNullable<ProjectReadiness['taskDefaults']> & { issue: number };
