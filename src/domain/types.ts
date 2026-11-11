export interface Actor { role: string; sessionId: string }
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
