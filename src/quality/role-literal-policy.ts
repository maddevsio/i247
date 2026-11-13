import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const roleNames = new Set(['supervisor', 'coordinator', 'implementer', 'reviewer', 'acceptor']);
const comparisons = new Set([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);

function roleReference(node: ts.Node): boolean {
  if (ts.isParenthesizedExpression(node)) return roleReference(node.expression);
  return ts.isIdentifier(node) ? /role(?:id)?$/i.test(node.text)
    : ts.isPropertyAccessExpression(node) && /role(?:id)?$/i.test(node.name.text);
}

function roleLiteral(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) ? roleNames.has(node.text)
    : ts.isArrayLiteralExpression(node) && node.elements.some(roleLiteral);
}

function forbiddenComparison(node: ts.Node): boolean {
  if (ts.isBinaryExpression(node) && comparisons.has(node.operatorToken.kind)) {
    return roleReference(node.left) && roleLiteral(node.right) || roleReference(node.right) && roleLiteral(node.left);
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'includes') {
    return node.arguments.some(roleReference) && roleLiteral(node.expression.expression);
  }
  return ts.isSwitchStatement(node) && roleReference(node.expression)
    && node.caseBlock.clauses.some(clause => ts.isCaseClause(clause) && roleLiteral(clause.expression));
}

/** Authority must follow configured capabilities/topology rather than built-in role IDs. */
export function roleLiteralErrors(root: string, sources: string[]): string[] {
  return sources.filter(path => path.endsWith('.ts')).flatMap(path => {
    const file = ts.createSourceFile(path, readFileSync(join(root, 'src', path), 'utf8'), ts.ScriptTarget.Latest, true);
    const errors: string[] = [];
    const visit = (node: ts.Node) => {
      if (forbiddenComparison(node)) errors.push(`Role-name literal comparison: src/${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
      ts.forEachChild(node, visit);
    };
    visit(file);
    return errors;
  });
}
