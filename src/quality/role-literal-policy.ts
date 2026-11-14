import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const roleNames = new Set(['supervisor', 'coordinator', 'implementer', 'reviewer', 'acceptor']);
const comparisons = new Set([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);

function unwrap(node: ts.Node): ts.Node {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)
    || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ? unwrap(node.expression) : node;
}

function roleReference(input: ts.Node, aliases: Set<string>): boolean {
  const node = unwrap(input);
  if (ts.isIdentifier(node) && aliases.has(node.text)) return true;
  const name = ts.isPropertyAccessExpression(node) ? node.name
    : ts.isElementAccessExpression(node) ? unwrap(node.argumentExpression) : node;
  return (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && /role(?:id|name)?$/i.test(name.text);
}

function roleLiteral(input: ts.Node): boolean {
  const node = unwrap(input);
  return ts.isStringLiteralLike(node) ? roleNames.has(node.text)
    : ts.isArrayLiteralExpression(node) && node.elements.some(roleLiteral);
}

function forbiddenComparison(node: ts.Node, aliases: Set<string>): boolean {
  if (ts.isBinaryExpression(node) && comparisons.has(node.operatorToken.kind)) {
    return roleReference(node.left, aliases) && roleLiteral(node.right) || roleReference(node.right, aliases) && roleLiteral(node.left);
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'includes') {
    return node.arguments.some(argument => roleReference(argument, aliases)) && roleLiteral(node.expression.expression);
  }
  return ts.isSwitchStatement(node) && roleReference(node.expression, aliases)
    && node.caseBlock.clauses.some(clause => ts.isCaseClause(clause) && roleLiteral(clause.expression));
}

function roleAliases(file: ts.SourceFile) {
  const aliases = new Set<string>();
  let changed = true;
  const visit = (node: ts.Node) => {
    const binding = ts.isVariableDeclaration(node) ? { name: node.name, value: node.initializer }
      : ts.isBindingElement(node) ? { name: node.name, value: node.propertyName ?? node.name }
      : ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? { name: node.left, value: node.right } : null;
    if (binding?.value && ts.isIdentifier(binding.name) && !aliases.has(binding.name.text) && roleReference(binding.value, aliases)) {
      aliases.add(binding.name.text);
      changed = true;
    }
    ts.forEachChild(node, visit);
  };
  while (changed) { changed = false; visit(file); }
  return aliases;
}

/** Authority must follow configured capabilities/topology rather than built-in role IDs. */
export function roleLiteralErrors(root: string, sources: string[]): string[] {
  return sources.filter(path => path.endsWith('.ts')).flatMap(path => {
    const file = ts.createSourceFile(path, readFileSync(join(root, 'src', path), 'utf8'), ts.ScriptTarget.Latest, true);
    const errors: string[] = [];
    const aliases = roleAliases(file);
    const visit = (node: ts.Node) => {
      if (forbiddenComparison(node, aliases)) errors.push(`Role-name literal comparison: src/${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
      ts.forEachChild(node, visit);
    };
    visit(file);
    return errors;
  });
}
