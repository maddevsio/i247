import { z } from 'zod';
import { loadConfig } from '../config/config-file.js';
import { decisionsFor } from '../publication/decisions.js';
import type { FactoryConfig } from '../config/config.js';

const reviewVerdicts = ['approve', 'changes'];
const decisionVerdicts = [...reviewVerdicts, 'accept', 'reject'];
const description = 'Decision verdicts use selected configuration and role; without selectors, legacy verdicts are shown.';
const defaultReviewSchema = z.enum(reviewVerdicts).describe(description);
const defaultDecisionSchema = z.enum(decisionVerdicts).describe(description);
const lastConfigured = new Map<string, { key: string; schema: typeof defaultReviewSchema }>();

/** Startup selectors specialize configured decisions; payloads never select identity. */
export function verdictSchema(command: string, selectors: Record<string, unknown>, factory?: FactoryConfig) {
  if (command !== 'review' && command !== 'decide') return undefined;
  const fallback = command === 'review' ? defaultReviewSchema : defaultDecisionSchema;
  if (factory || typeof selectors.config === 'string') {
    const config = factory ?? loadConfig(selectors.config as string);
    const settings = config.githubReadiness;
    if (settings) {
      const policies = Object.entries(decisionsFor(settings)).filter(([purpose, policy]) =>
        (command !== 'review' || purpose === 'review') && (selectors.role === undefined || policy.roles.includes(String(selectors.role))));
      const configured = policies.flatMap(([, policy]) => Object.values(policy.verdicts));
      if (configured.length) {
        const values = [...new Set(configured)];
        const key = JSON.stringify(values);
        const previous = lastConfigured.get(command);
        if (previous?.key === key) return previous.schema;
        // oxlint-disable-next-line zod/no-function-scoped-schema -- The configured enum is unknown until startup and cached by its ordered values.
        const schema = z.enum(values).describe(description);
        lastConfigured.set(command, { key, schema });
        return schema;
      }
    }
  }
  return fallback;
}
