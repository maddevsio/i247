import { z } from 'zod';
import { loadConfig } from '../config/config-file.js';
import { decisionsFor } from '../publication/decisions.js';
import type { FactoryConfig } from '../config/config.js';

/** Startup selectors specialize configured decisions; payloads never select identity. */
export function verdictSchema(command: string, selectors: Record<string, unknown>, factory?: FactoryConfig) {
  if (!['review', 'decide'].includes(command)) return undefined;
  let values = command === 'review' ? ['approve', 'changes'] : ['approve', 'changes', 'accept', 'reject'];
  if (typeof selectors.project === 'string' && (factory || typeof selectors.config === 'string')) {
    const config = factory ?? loadConfig(selectors.config as string);
    const settings = config.projects[selectors.project]?.githubReadiness;
    if (settings) {
      const policies = Object.entries(decisionsFor(settings)).filter(([purpose, policy]) =>
        (command !== 'review' || purpose === 'review') && (selectors.role === undefined || policy.roles.includes(String(selectors.role))));
      const configured = policies.flatMap(([, policy]) => Object.values(policy.verdicts));
      if (configured.length) values = [...new Set(configured)];
    }
  }
  return z.enum(values).describe('Decision verdicts use selected configuration/project/role; without selectors, legacy verdicts are shown.');
}
