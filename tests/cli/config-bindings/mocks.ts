import { vi } from 'vitest';

vi.mock('../../../src/github/process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../../src/capacity/ade-snapshot.js', () => ({ adeCapacity: vi.fn(), t3CapacityInventory: vi.fn() }));
vi.mock('../../../src/capacity/codex-account.js', () => ({ observeCodexAccount: vi.fn() }));
