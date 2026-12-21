import { vi } from 'vitest';

vi.mock('../../../src/github/process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../../src/capacity/native.js', () => ({ builtinCapacity: vi.fn() }));
vi.mock('../../../src/capacity/codex-account.js', () => ({ observeCodexAccount: vi.fn() }));
