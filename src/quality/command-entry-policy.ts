import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** Dynamic command roots only register side effects; exports require ordinary import reachability. */
export function commandEntryErrors(root: string, sources: string[]): string[] {
  return sources.filter(path => /^commands\/[^/]+\/entry\.ts$/.test(path)).flatMap(path => {
    const file = ts.createSourceFile(path, readFileSync(join(root, 'src', path), 'utf8'), ts.ScriptTarget.Latest, true);
    const exports = file.statements.some(statement => ts.isExportDeclaration(statement) || ts.isExportAssignment(statement)
      || (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)));
    return exports ? [`Command entry must be side-effect-only (no exports): src/${path}`] : [];
  });
}
