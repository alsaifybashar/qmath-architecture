import { deref, isObj, type Obj } from './refs.js';
import { compareSchemas } from './schema.js';
import { SHARED_DOC, type Docs, type Node, type Violation, type ViolationKind } from './types.js';

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'];

interface Operation {
  readonly op: Obj;
  readonly pathItem: Obj;
  /** Document that holds the operation, for resolving relative `$ref`s. */
  readonly doc: string;
  readonly security: unknown;
}

interface Parameter {
  readonly required: boolean;
  readonly schema: Node | null;
}

const asObj = (value: unknown): Obj => (isObj(value) ? value : {});

function collectOperations(docs: Docs, names: readonly string[]): Map<string, Operation> {
  const operations = new Map<string, Operation>();
  for (const name of names) {
    const root = asObj(docs[name]);
    const serverUrl = asObj(Array.isArray(root['servers']) ? root['servers'][0] : undefined)['url'];
    const prefix = typeof serverUrl === 'string' ? serverUrl.replace(/\/$/, '') : '';
    for (const [path, rawItem] of Object.entries(asObj(root['paths']))) {
      const item = deref(docs, { schema: rawItem, doc: name }).node;
      const pathItem = asObj(item.schema);
      for (const method of METHODS) {
        const op = pathItem[method];
        if (isObj(op)) {
          operations.set(`${method.toUpperCase()} ${prefix}${path}`, { op, pathItem, doc: item.doc, security: root['security'] });
        }
      }
    }
  }
  return operations;
}

function collectParameters(docs: Docs, operation: Operation): Map<string, Parameter> {
  const params = new Map<string, Parameter>();
  for (const list of [operation.pathItem['parameters'], operation.op['parameters']]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const node = deref(docs, { schema: raw, doc: operation.doc }).node;
      const param = asObj(node.schema);
      params.set(`${String(param['in'])}:${String(param['name'])}`, {
        required: param['required'] === true,
        schema: param['schema'] === undefined ? null : { schema: param['schema'], doc: node.doc },
      });
    }
  }
  return params;
}

function securityKeys(security: unknown): { open: boolean; alternatives: Set<string> } {
  const alternatives = new Set<string>();
  let open = !Array.isArray(security) || security.length === 0;
  if (Array.isArray(security)) {
    for (const requirement of security) {
      const names = Object.keys(asObj(requirement)).sort();
      if (names.length === 0) open = true;
      alternatives.add(names.join('+'));
    }
  }
  return { open, alternatives };
}

interface Access {
  readonly kind: string;
  readonly role: string | undefined;
  readonly flags: ReadonlySet<string>;
}

/**
 * The access part of `x-qmath-auth` (text before the first comma): alternatives joined by " or ", each a level
 * (`public`, `student`, `admin:<role>`, or a token kind such as `ical-token`) with `+tier` / `+stepup` flags and an
 * optional note; an `auth_time` note means recent authentication is required.
 */
function parseAccess(raw: unknown): Access[] | undefined {
  if (typeof raw !== 'string') return undefined;
  const main = raw.split(',')[0] ?? '';
  return main.split(/\s+or\s+/).map((alternative) => {
    const flags = new Set<string>();
    let text = alternative.trim();
    const note = /\(([^)]*)\)/.exec(text);
    if (note) {
      if ((note[1] ?? '').includes('auth_time')) flags.add('recent-auth');
      text = text.replace(note[0], '').trim();
    }
    const [level = '', ...extra] = text.split('+').map((part) => part.trim());
    for (const flag of extra) flags.add(flag);
    return level.startsWith('admin:') ? { kind: 'admin', role: level.slice('admin:'.length), flags } : { kind: level, role: undefined, flags };
  });
}

/** Whether `head` lets in everyone `base` let in. */
function admits(head: Access, base: Access): boolean {
  if (head.kind === 'public') return true;
  if (head.kind !== base.kind) return false;
  if ([...head.flags].some((flag) => !base.flags.has(flag))) return false;
  return head.kind !== 'admin' || head.role === 'any' || head.role === base.role;
}

function content(docs: Docs, holder: Node): Obj {
  return asObj(asObj(deref(docs, holder).node.schema)['content']);
}

function compareOperation(route: string, base: Operation, head: Operation, baseDocs: Docs, headDocs: Docs): Violation[] {
  const out: Violation[] = [];
  const add = (kind: ViolationKind, location: string, message: string): void => {
    out.push({ kind, location, message });
  };

  const baseAuth = securityKeys(base.op['security'] ?? base.security);
  const headAuth = securityKeys(head.op['security'] ?? head.security);
  if (baseAuth.open && !headAuth.open) add('auth-tightened', route, 'a public route now requires authentication');
  else if (!baseAuth.open && !headAuth.open && ![...headAuth.alternatives].some((a) => baseAuth.alternatives.has(a))) {
    add('auth-tightened', route, 'the accepted security schemes changed');
  }
  const baseAccess = parseAccess(base.op['x-qmath-auth']);
  const headAccess = parseAccess(head.op['x-qmath-auth']);
  if (baseAccess && headAccess && baseAccess.some((b) => !headAccess.some((h) => admits(h, b)))) {
    add('auth-tightened', route, `x-qmath-auth narrowed from "${String(base.op['x-qmath-auth'])}" to "${String(head.op['x-qmath-auth'])}"`);
  }

  const baseParams = collectParameters(baseDocs, base);
  const headParams = collectParameters(headDocs, head);
  for (const [key, param] of baseParams) {
    const location = `${route}: parameter ${key}`;
    const next = headParams.get(key);
    if (!next) add('parameter-removed', location, 'parameter removed');
    else {
      if (next.required && !param.required) add('parameter-now-required', location, 'optional parameter is now required');
      if (param.schema && next.schema) out.push(...compareSchemas(baseDocs, headDocs, param.schema, next.schema, location, { mode: 'request', allowDeprecatedRemoval: true }));
    }
  }
  for (const [key, param] of headParams) {
    if (param.required && !baseParams.has(key)) add('required-parameter-added', `${route}: parameter ${key}`, 'new required parameter');
  }

  const baseBody = base.op['requestBody'] === undefined ? null : deref(baseDocs, { schema: base.op['requestBody'], doc: base.doc }).node;
  const headBody = head.op['requestBody'] === undefined ? null : deref(headDocs, { schema: head.op['requestBody'], doc: head.doc }).node;
  const bodyLocation = `${route}: request body`;
  if (baseBody && !headBody) add('request-body-removed', bodyLocation, 'request body removed');
  if (headBody && asObj(headBody.schema)['required'] === true && asObj(baseBody?.schema)['required'] !== true) {
    add('request-body-now-required', bodyLocation, 'the request body is now required');
  }
  if (baseBody && headBody) {
    const headContent = content(headDocs, headBody);
    for (const [media, entry] of Object.entries(content(baseDocs, baseBody))) {
      if (!(media in headContent)) add('media-type-removed', `${bodyLocation} ${media}`, 'media type no longer accepted');
      else out.push(...compareContent(baseDocs, headDocs, baseBody.doc, headBody.doc, entry, headContent[media], `${bodyLocation} ${media}`, 'request'));
    }
  }

  const baseResponses = asObj(base.op['responses']);
  const headResponses = asObj(head.op['responses']);
  for (const [status, rawResponse] of Object.entries(baseResponses)) {
    const location = `${route}: response ${status}`;
    const successful = status.startsWith('2');
    if (!(status in headResponses)) {
      if (successful) add('response-removed', location, 'success response removed');
      continue;
    }
    const baseResponse = deref(baseDocs, { schema: rawResponse, doc: base.doc }).node;
    const headResponse = deref(headDocs, { schema: headResponses[status], doc: head.doc }).node;
    const headContent = content(headDocs, headResponse);
    for (const [media, entry] of Object.entries(content(baseDocs, baseResponse))) {
      if (!(media in headContent)) {
        if (successful) add('media-type-removed', `${location} ${media}`, 'media type no longer returned');
      } else {
        out.push(...compareContent(baseDocs, headDocs, baseResponse.doc, headResponse.doc, entry, headContent[media], `${location} ${media}`, 'response'));
      }
    }
  }
  return out;
}

function compareContent(
  baseDocs: Docs,
  headDocs: Docs,
  baseDoc: string,
  headDoc: string,
  baseEntry: unknown,
  headEntry: unknown,
  location: string,
  mode: 'request' | 'response',
): Violation[] {
  const b = asObj(baseEntry)['schema'];
  const h = asObj(headEntry)['schema'];
  if (b === undefined || h === undefined) return [];
  return compareSchemas(baseDocs, headDocs, { schema: b, doc: baseDoc }, { schema: h, doc: headDoc }, location, { mode, allowDeprecatedRemoval: true });
}

const apiDocs = (docs: Docs): string[] => Object.keys(docs).filter((name) => name !== SHARED_DOC && isObj(asObj(docs[name])['paths']));

/**
 * Breaking OpenAPI changes. With `module`, only operations the base document `<module>.yaml` declares are checked;
 * they are looked up in every head document so a route that moved between modules is not reported.
 */
export function compareOpenApi(baseDocs: Docs, headDocs: Docs, module?: string): Violation[] {
  const baseNames = module === undefined ? apiDocs(baseDocs) : apiDocs(baseDocs).filter((name) => name === `${module}.yaml`);
  const baseOperations = collectOperations(baseDocs, baseNames);
  const headOperations = collectOperations(headDocs, apiDocs(headDocs));
  const out: Violation[] = [];
  for (const [route, base] of baseOperations) {
    const head = headOperations.get(route);
    if (head) out.push(...compareOperation(route, base, head, baseDocs, headDocs));
    else {
      // api.md §2.6: a /v1 route may go once its /v2 has been served in parallel for a release, or (pre-launch rule)
      // once the base marks it `deprecated`.
      const v2 = route.replace('/v1/', '/v2/');
      const retired = base.op['deprecated'] === true || (v2 !== route && baseOperations.has(v2) && headOperations.has(v2));
      if (!retired) out.push({ kind: 'operation-removed', location: route, message: 'route removed' });
    }
  }
  return out;
}
