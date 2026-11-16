import type { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';

type Project = FactoryConfig['projects'][string];
export type Scope = { audience?: 'coordination' | 'supervision'; roles?: string[]; stages?: string[]; verbs?: string[] };
type Claim = { scope: Scope; action: string; effect: 'required' | 'forbidden' }
  | { lower: string; upper: string };
export type Unit = {
  id: string; version: number; kind: 'rule' | 'sensor' | 'check' | 'context';
  applies: Scope; deliver: { point: 'briefing' | 'turn'; verbs?: string[] }[];
  params: Record<string, { schema: z.ZodType; default: unknown } | { schema: z.ZodType; fromConfig: (project: Project) => unknown }>;
  render: (params: Record<string, unknown>, context: { decision: boolean; submitting: boolean }) => string;
  until?: { repository: string; number: number };
  claim?: Claim;
};
