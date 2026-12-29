export const CATALOG_SCORE = 75;
export const REQUIRED_SCORE = 100;
export const VERSION = '3.62.0';
export const ACTION = '13283b4a4ad4b645560639cf6648f3cf3014ca61';
export const POLICY = 'repository-default-catalog75-required100-no-critical-or-high-v3';

// Names and maximum points from the pinned repository/default report.
export const CHECKS: Record<string, Record<string, number>> = {
  "Security": {
    "SECURITY.md found": 3,
    "LICENSE found": 3,
    "No hardcoded secrets": 7,
    "Runtime credential access": 0,
    "No dangerous MCP commands": 0,
    "MCP remote transports are hardened": 0,
    "No approval bypass defaults": 3,
    "Cisco MCP scan completed": 0,
    "No elevated Cisco MCP findings": 0,
    "MCP sources analyzable": 0
  },
  "Operational Security": {
    "Third-party GitHub Actions pinned to SHAs": 5,
    "No write-all GitHub Actions permissions": 4,
    "No privileged untrusted checkout patterns": 5,
    "Dependabot configured for automation surfaces": 3,
    "Dependency manifests have lockfiles": 3
  },
  "Best Practices": {
    "README.md found": 3,
    "Skills directory exists if declared": 0,
    "SKILL.md frontmatter": 0,
    "No .env files committed": 3
  },
  "Code Quality": {
    "No eval or Function constructor": 5,
    "No shell injection patterns": 5
  }
};
