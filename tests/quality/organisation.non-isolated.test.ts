import { afterEach, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPlacement } from '../../src/quality/organisation-placement.js';
import { runOrganisationCheck } from '../../src/quality/organisation.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(paths: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'organisation-'));
  roots.push(root);
  copyFileSync('.organisation.json', join(root, '.organisation.json'));
  for (const path of ['src/domain/owner.ts', 'tests/domain/owner.test.ts', ...paths]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
  return root;
}
const sharedFixtures = Array.from({ length: 64 }, (_, index) => `tests/fixtures/helper-${index}.ts`);

it('accepts entry points, mirrored variants and shared fixtures at the exact directory limit', () => {
  const workReceiptSources = ['src/state/work-receipts.ts', 'src/state/work-migrations/0001-checkpoint.ts'];
  const root = fixture(['src/main.ts', 'src/ci/ci-runner-main.ts', 'tests/domain/owner.failure.test.ts', 'tools/release/pack.ts', 'tests/release/pack.test.ts', ...workReceiptSources, ...sharedFixtures]);
  for (const path of workReceiptSources) copyFileSync(path, join(root, path));
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
  try { expect(() => runOrganisationCheck()).not.toThrow(); }
  finally { cwd.mockRestore(); }
});
it('reports every top-level domain file, orphan test and over-limit directory', () => {
  const root = fixture(['src/stray.json', 'tests/domain/missing.test.ts', ...sharedFixtures, 'tests/fixtures/extra.txt']);
  writeFileSync(join(root, 'src/stray.json'), '{}');
  expect(() => runOrganisationCheck(root)).toThrow([
    'Top-level domain file: src/stray.json; use src/<domain>/<file>',
    'Orphan test: tests/domain/missing.test.ts (expected src/domain/missing.ts or tools/domain/missing.ts)',
    'Directory file limit: tests/fixtures (65 > 64)',
  ].join('\n'));
});

it('rejects a misplaced binary helper in the paths-only pass', () => {
  const root = fixture(['bin/i247.mjs', 'bin/build.mjs', 'src/state/work-migrations/bad.ts', 'src/runtime/nested/t3-new-transport.ts', 'src/domain/domain-owner.ts', 'src/t3/new-transport.ts', 'src/runtime/t3-read-session.ts']);
  expect(checkPlacement(root).errors.toSorted()).toEqual([
    'Invalid placement: bin/build.mjs; put build helpers in scripts/build/.',
    'Invalid migration placement: src/state/work-migrations/bad.ts; use src/state/work-migrations/0001-purpose.ts.',
    'Invalid placement: src/domain/domain-owner.ts repeats its directory name; use src/domain/owner.ts.',
    'Invalid placement: src/runtime/t3-read-session.ts; use src/ade/t3/read-session.ts.',
    'Invalid placement: src/runtime/nested/t3-new-transport.ts; use src/ade/t3/new-transport.ts.',
    'Invalid placement: src/t3/new-transport.ts; use src/ade/t3/new-transport.ts.',
  ].toSorted());
});

it('accepts backend adapter and shared apply paths and rejects the legacy scheduler paths', () => {
  const paths = {
    'orca-schedule-host.ts': 'ade/orca/schedule-host.ts',
    'orca-schedule.ts': 'ade/orca/schedule.ts',
    'schedule-orca-digest.ts': 'ade/orca/digest-delivery.ts',
    't3-schedule-cli.ts': 'schedules/schedule-apply.ts',
    't3-schedule-plan.ts': 'ade/t3/schedule-plan.ts',
    't3-schedule-reconcile.ts': 'ade/t3/schedule-reconcile.ts',
  };
  const root = fixture(Object.entries(paths).flatMap(([file, target]) => [`src/schedules/${file}`, `src/${target}`]));
  const expected = Object.entries(paths).map(([file, target]) => `Invalid placement: src/schedules/${file}; use src/${target}.`);
  expect(checkPlacement(root).errors.toSorted()).toEqual(expected.toSorted());
});

it('rejects executing the receipt schema after the transaction has written and committed', () => {
  const writer = 'src/state/work-receipts.ts';
  const migration = 'src/state/work-migrations/0001-checkpoint.ts';
  const root = fixture([writer, migration]);
  const source = readFileSync(writer, 'utf8');
  const schemaCall = '      db.exec(migration);';
  const reordered = source.replace(schemaCall + '\n', '').replace("      db.exec('COMMIT');", "      db.exec('COMMIT');\n" + schemaCall);
  writeFileSync(join(root, writer), reordered);
  expect(() => runOrganisationCheck(root)).toThrow('Invalid work receipt migration registration');
});

it.each([
  "const native = 'Use orca-ide orchestration worker-start';",
  "const catalog = caller.backend === 't3' ? primary : secondary;",
])('rejects locally owned host guidance in a generic onboarding consumer', source => {
  const path = 'src/onboarding/setup.ts';
  const root = fixture([path]);
  writeFileSync(join(root, path), source);
  expect(() => runOrganisationCheck(root)).toThrow('ADE guidance ownership: src/onboarding/setup.ts');
});

it('accepts a generic onboarding consumer that requests selected guidance', () => {
  const path = 'src/onboarding/setup.ts';
  const root = fixture([path]);
  writeFileSync(join(root, path), "import { hostGuidance } from '../ade/guidance.js';\nconst guidance = hostGuidance(caller.backend);\n");
  expect(() => runOrganisationCheck(root)).not.toThrow();
});

it.each(['src/onboarding/start.ts', 'src/onboarding/startup-factory.ts'])('guards startup guidance ownership in %s', path => {
  const root = fixture([path]);
  const route = "const legacyRoute = caller.backend === 'orca';\n";
  writeFileSync(join(root, path), route);
  expect(() => runOrganisationCheck(root)).not.toThrow();
  writeFileSync(join(root, path), route + "const retry = 'i247 startup --ade orca';\n");
  expect(() => runOrganisationCheck(root)).toThrow(`ADE guidance ownership: ${path}`);
});
