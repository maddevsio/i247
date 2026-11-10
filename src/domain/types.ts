import type { EvidenceKind } from '../config.js';

export interface Actor { role: string; sessionId: string }
export interface Assignment extends Actor {
  id: string;
  taskId: string;
  stage: string;
  status: 'active' | 'ended';
  workCycle: number;
}
export interface Evidence {
  kind: EvidenceKind;
  revision: string;
  passed: boolean;
  sessionId: string;
  detail: string;
  source?: 'declaration' | 'runner';
  verificationAttemptId?: string;
  workCycle: number;
}
export interface Task {
  id: string;
  requestId: string;
  projectId: string;
  processId: string;
  title: string;
  stage: string;
  version: number;
  activation: number;
  workCycle: number;
  revision: string | null;
  workAuthor: string | null;
  assignmentId: string | null;
  stopped: boolean;
  stopReason: string | null;
  evidence: Evidence[];
}
export interface Session extends Actor { threadId: string; link: string }
export interface LaunchIntent {
  id: string;
  requestId: string;
  taskId: string;
  stage: string;
  activation: number;
  role: string;
  profile: string;
  provider: string;
  model: string;
  projectId: string;
  projectRoot: string;
  t3ProjectId: string | null;
  objective: string;
  context: Record<string, string>;
  sessionId: string;
  status: 'pending' | 'bound';
}
export interface AuditEvent {
  id: string;
  taskId: string;
  action: string;
  actor: Actor;
  version: number;
}

export interface VerificationResult {
  passed: boolean;
  command: string[];
  checkout: string;
  before: string | null;
  after: string | null;
  exitCode: number | null;
  signal: string | null;
  error: string | null;
  stdout: string;
  stderr: string;
}
export interface VerificationAttempt extends Actor {
  id: string;
  taskId: string;
  revision: string;
  workCycle: number;
  assignmentId: string;
  check: string;
  status: 'running' | 'completed';
  result: VerificationResult | null;
  evidenceRecorded: boolean;
}
