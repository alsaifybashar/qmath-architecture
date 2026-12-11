export type ViolationKind =
  | 'event-removed'
  | 'publisher-removed'
  | 'property-removed'
  | 'required-property-added'
  | 'property-now-required'
  | 'property-now-optional'
  | 'type-changed'
  | 'enum-value-removed'
  | 'enum-value-added'
  | 'constraint-tightened'
  | 'operation-removed'
  | 'parameter-removed'
  | 'required-parameter-added'
  | 'parameter-now-required'
  | 'request-body-removed'
  | 'request-body-now-required'
  | 'response-removed'
  | 'media-type-removed'
  | 'auth-tightened'
  | 'schema-version-not-bumped';

export interface Violation {
  readonly kind: ViolationKind;
  /** Where the change is, for example `event exam.graded: data.score` or `GET /api/billing/v1/plans: response 200`. */
  readonly location: string;
  readonly message: string;
}

/** Documents by file name (OpenAPI) or a single anonymous document (JSON Schema). */
export type Docs = Readonly<Record<string, unknown>>;

/** A schema together with the document its `$ref`s are relative to. */
export interface Node {
  readonly schema: unknown;
  readonly doc: string;
}

export interface ModuleEventRoles {
  readonly publishes: readonly string[];
  readonly consumes: readonly string[];
}

/** Everything the checker compares, read from one revision of `packages/contracts`. */
export interface ContractSnapshot {
  /** JSON Schema of the whole event `detail` (`{ meta, data }`), by detail-type. */
  readonly events: Readonly<Record<string, unknown>>;
  readonly matrix: Readonly<Record<string, ModuleEventRoles>>;
  /** Parsed OpenAPI documents by file name, for example `billing.yaml` and `shared.yaml`. */
  readonly openapi: Docs;
}

export const SHARED_DOC = 'shared.yaml';
