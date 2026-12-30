import { vi } from 'vitest';

// Register the shared host/catalog boundaries before either onboarding entry point loads.
vi.mock('../../../src/onboarding/process.js', async original => ({
  ...await original<typeof import('../../../src/onboarding/process.js')>(), probe: vi.fn(),
}));
vi.mock('../../../src/native/catalog.js', async original => ({
  ...await original<typeof import('../../../src/native/catalog.js')>(),
  nativeCatalog: vi.fn(() => ({ field: { id: 'p', options: [] }, types: [] })), nativeOption: vi.fn(),
}));
vi.mock('../../../src/onboarding/bootstrap-transport.js', () => ({
  bootstrapFileMetadata: vi.fn(() => ({ pid: 1, output: [], signal: null, status: 0, stdout: 'HTTP/2.0 200 OK', stderr: '' })),
}));

vi.mock('../../../src/ade/t3/provider-usage.js', () => ({
  readT3ProviderUsage: vi.fn(async () => ({
    environmentId: 'local-t3', complete: true, providers: [{
      instanceId: 'codex', driver: 'codex', enabled: true, installed: true, auth: { status: 'authenticated' },
      models: ['configured', 'gpt-6.2-sol', 'gpt-6.3-astra'].map(slug => ({ slug, capabilities: { optionDescriptors: [
        { id: 'reasoningEffort', type: 'select', options: ['low', 'medium', 'high', 'xhigh'].map(id => ({ id })) },
        { id: 'serviceTier', type: 'select', options: [{ id: 'default' }, { id: 'priority' }] },
      ] } })),
    }],
  })),
}));
vi.mock('../../../src/ade/t3/profile-readback.js', () => ({ readEffectiveT3Profile: vi.fn(async () => undefined) }));
