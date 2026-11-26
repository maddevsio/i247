import { vi } from 'vitest';

// Register the shared host/catalog boundaries before either onboarding entry point loads.
vi.mock('../../../src/onboarding/process.js', async original => ({
  ...await original<typeof import('../../../src/onboarding/process.js')>(), probe: vi.fn(),
}));
vi.mock('../../../src/native/native-catalog.js', async original => ({
  ...await original<typeof import('../../../src/native/native-catalog.js')>(),
  nativeCatalog: vi.fn(() => ({ field: { id: 'p', options: [] }, types: [] })), nativeOption: vi.fn(),
}));
vi.mock('../../../src/onboarding/bootstrap-transport.js', () => ({
  bootstrapFileMetadata: vi.fn(() => ({ pid: 1, output: [], signal: null, status: 0, stdout: 'HTTP/2.0 200 OK', stderr: '' })),
}));
