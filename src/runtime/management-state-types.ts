export interface WorkflowAssignment {
  run: string;
  issue: number;
  requirements: string;
}

export interface WorkflowCandidate {
  repository: string;
  pr: number;
  head: string;
}

export interface WorkflowThread {
  threadId: string;
  environment: string;
}
