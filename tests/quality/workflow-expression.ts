import { parseSync, type Expression, type MemberExpression } from 'oxc-parser';

type Value = string | number | boolean | null | undefined | string[];
type Context = Readonly<Record<string, unknown>>;
type Read = (context: Context) => Value;

const fields = new Set([
  'inputs.candidate_batch', 'inputs.merge_short_sha', 'inputs.expected_merge', 'inputs.expected_sha',
  'inputs.expected_base', 'inputs.candidate_short_sha', 'inputs.base_short_sha', 'inputs.candidate_pr',
  'inputs.runner_lane', 'inputs.candidate_ref', 'github.event.repository.private', 'github.ref_name',
  'github.repository', 'github.ref', 'github.event_name', 'github.run_id', 'vars.CI_CANDIDATE_RUNS_ON', 'vars.CI_RUNS_ON',
]);

function unsupported(): never {
  throw new Error('Unsupported Check workflow expression');
}

function memberPath(node: MemberExpression): string[] {
  if (node.computed || node.optional || node.property.type !== 'Identifier') return unsupported();
  const receiver = node.object;
  if (receiver.type === 'Identifier') return [receiver.name, node.property.name];
  if (receiver.type === 'MemberExpression') return [...memberPath(receiver), node.property.name];
  return unsupported();
}

function readField(context: Context, path: string[]): Value {
  let value: unknown = context;
  for (const name of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = Object.getOwnPropertyDescriptor(value, name)?.value as unknown;
  }
  if (value === undefined || typeof value === 'string' || typeof value === 'boolean') return value;
  return unsupported();
}

function format(template: Value, values: Value[]): string {
  if (typeof template !== 'string') return unsupported();
  return template.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)] ?? ''));
}

function jsonRunner(value: Value): string[] {
  if (typeof value !== 'string') return unsupported();
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || !parsed.every((item: unknown) => typeof item === 'string')) return unsupported();
  return parsed;
}

function compileCall(node: Extract<Expression, { type: 'CallExpression' }>): Read {
  if (node.optional || node.callee.type !== 'Identifier') return unsupported();
  const args = node.arguments.map(argument => argument.type === 'SpreadElement' ? unsupported() : compile(argument));
  const [first, ...rest] = args;
  if (node.callee.name === 'cancelled' && args.length === 0) return context => readField(context, ['cancelled']);
  if (node.callee.name === 'format' && first) return context => format(first(context), rest.map(read => read(context)));
  if (node.callee.name === 'fromJSON' && args.length === 1) return context => jsonRunner(first(context));
  return unsupported();
}

function compileOperator(node: Extract<Expression, { type: 'LogicalExpression' | 'BinaryExpression' }>): Read {
  if (node.left.type === 'PrivateIdentifier') return unsupported();
  const left = compile(node.left);
  const right = compile(node.right);
  if (node.operator === '&&') return context => left(context) && right(context);
  if (node.operator === '||') return context => left(context) || right(context);
  if (node.operator === '==') return context => left(context) === right(context);
  if (node.operator === '!=') return context => left(context) !== right(context);
  return unsupported();
}

function compile(node: Expression): Read {
  if (node.type === 'Literal') {
    const { value } = node;
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return () => value;
  }
  if (node.type === 'MemberExpression') {
    const path = memberPath(node);
    if (!fields.has(path.join('.'))) return unsupported();
    return context => readField(context, path);
  }
  if (node.type === 'LogicalExpression' || node.type === 'BinaryExpression') return compileOperator(node);
  if (node.type === 'CallExpression') return compileCall(node);
  if (node.type === 'UnaryExpression' && node.operator === '!') {
    const operand = compile(node.argument);
    return context => !operand(context);
  }
  return unsupported();
}

/** Validate the full expression before reading inputs, including short-circuited branches. */
export function workflowExpression(source: string): Read {
  if (source.length > 2048) return unsupported();
  const { program, errors } = parseSync('workflow-expression.js', source);
  const [statement] = program.body;
  if (errors.length || program.body.length !== 1 || statement?.type !== 'ExpressionStatement') return unsupported();
  return compile(statement.expression);
}
