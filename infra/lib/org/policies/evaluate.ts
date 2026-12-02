import type { PolicyDocument, PolicyStatement } from './index.js';

export type RequestContext = Readonly<Record<string, string | readonly string[]>>;

export interface AuthorizationRequest {
  readonly action: string;
  readonly resource?: string;
  readonly context?: RequestContext;
}

export interface Verdict {
  readonly allowed: boolean;
  readonly deniedBy: readonly string[];
}

const asArray = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

function globToRegExp(pattern: string, flags: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, flags);
}

const matchesAny = (patterns: string[], value: string, caseInsensitive: boolean): boolean =>
  patterns.some((p) => globToRegExp(p, caseInsensitive ? 'i' : '').test(value));

function matchesScope(statement: PolicyStatement, request: AuthorizationRequest): boolean {
  const resource = request.resource ?? '*';
  const actionHit =
    statement.Action !== undefined
      ? matchesAny(asArray(statement.Action), request.action, true)
      : !matchesAny(asArray(statement.NotAction), request.action, true);
  const resourceHit =
    statement.Resource !== undefined
      ? matchesAny(asArray(statement.Resource), resource, false)
      : statement.NotResource !== undefined
        ? !matchesAny(asArray(statement.NotResource), resource, false)
        : true;
  return actionHit && resourceHit;
}

// IAM policy variables such as ${aws:PrincipalAccount}; an unresolved variable never matches.
function substituteVariables(value: string, context: RequestContext): string {
  return value.replace(/\$\{([^}]+)\}/g, (_match, key: string) => {
    const resolved = context[key];
    return typeof resolved === 'string' ? resolved : `\u0000unresolved:${key}`;
  });
}

function conditionHolds(
  operator: string,
  key: string,
  expected: string | string[],
  context: RequestContext,
): boolean {
  const ifExists = operator.endsWith('IfExists');
  const base = ifExists ? operator.slice(0, -'IfExists'.length) : operator;
  const raw = context[key];
  const values = asArray(expected).map((v) => substituteVariables(v, context));
  if (base === 'Null') return values.some((v) => (v === 'true') === (raw === undefined));
  if (base === 'ForAllValues:StringNotEquals') {
    // Vacuously true when the key is absent, as in IAM.
    return raw === undefined || [raw].flat().every((v) => !values.includes(v));
  }
  const negated = base === 'StringNotEquals' || base === 'StringNotLike' || base === 'ArnNotLike';
  if (raw === undefined) return ifExists || negated;
  if (typeof raw !== 'string') throw new Error(`Test evaluator: multi-valued ${key} needs a ForAllValues operator`);
  const actual = raw;
  switch (base) {
    case 'StringEquals':
      return values.includes(actual);
    case 'StringNotEquals':
      return !values.includes(actual);
    case 'StringLike':
    case 'ArnLike':
      return matchesAny(values, actual, false);
    case 'StringNotLike':
    case 'ArnNotLike':
      return !matchesAny(values, actual, false);
    case 'Bool':
      return values.some((v) => v.toLowerCase() === actual.toLowerCase());
    default:
      throw new Error(`Unsupported condition operator in test evaluator: ${operator}`);
  }
}

function matchesConditions(statement: PolicyStatement, context: RequestContext): boolean {
  return Object.entries(statement.Condition ?? {}).every(([operator, keys]) =>
    Object.entries(keys).every(([key, expected]) => conditionHolds(operator, key, expected, context)),
  );
}

/**
 * Evaluates deny-only policy documents (SCPs and RCPs here are all Deny statements layered
 * on top of FullAWSAccess). A request is allowed unless some statement denies it.
 */
export function evaluateDenyPolicies(
  policies: Readonly<Record<string, PolicyDocument>>,
  request: AuthorizationRequest,
): Verdict {
  const context = request.context ?? {};
  const deniedBy: string[] = [];
  for (const [policyName, document] of Object.entries(policies)) {
    for (const statement of document.Statement) {
      if (statement.Effect !== 'Deny') {
        throw new Error(`${policyName}/${statement.Sid ?? '?'}: test evaluator supports Deny statements only`);
      }
      if (matchesScope(statement, request) && matchesConditions(statement, context)) {
        deniedBy.push(`${policyName}/${statement.Sid ?? '?'}`);
      }
    }
  }
  return { allowed: deniedBy.length === 0, deniedBy };
}
