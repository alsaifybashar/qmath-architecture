/* eslint-disable @typescript-eslint/no-explicit-any -- tests edit untyped JSON documents */
import { describe, expect, it } from 'vitest';
import { compareOpenApi } from '../../scripts/compat/openapi.js';
import { apiDoc, clone, kinds, operation } from './helpers.js';

const param = (name: string, required = false) => ({ name, in: 'query', required, schema: { type: 'string' } });

const baseDoc = () =>
  apiDoc('demo', {
    '/v1/things': {
      get: operation({ parameters: [param('q')] }),
      post: operation({
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } },
        responses: { '201': { description: 'created' } },
      }),
    },
    '/v1/things/{id}': { delete: operation() },
  });

const diff = (mutate: (doc: Record<string, any>) => void) => {
  const head = clone(baseDoc()) as Record<string, any>;
  mutate(head);
  return compareOpenApi({ 'demo.yaml': baseDoc() }, { 'demo.yaml': head });
};

describe('breaking OpenAPI changes', () => {
  it('rejects a removed route and a removed method', () => {
    expect(kinds(diff((d) => delete d['paths']['/v1/things/{id}']))).toEqual(['operation-removed']);
    expect(kinds(diff((d) => delete d['paths']['/v1/things'].post))).toEqual(['operation-removed']);
  });

  it('rejects a new required parameter and an optional one becoming required', () => {
    expect(kinds(diff((d) => d['paths']['/v1/things'].get.parameters.push(param('tenant', true))))).toEqual(['required-parameter-added']);
    expect(kinds(diff((d) => (d['paths']['/v1/things'].get.parameters = [param('q', true)])))).toEqual(['parameter-now-required']);
  });

  it('rejects a removed parameter and a changed parameter type', () => {
    expect(kinds(diff((d) => (d['paths']['/v1/things'].get.parameters = [])))).toEqual(['parameter-removed']);
    expect(kinds(diff((d) => (d['paths']['/v1/things'].get.parameters[0].schema = { type: 'integer' })))).toEqual(['type-changed']);
  });

  it('rejects a request body that becomes required or a new required body field', () => {
    expect(kinds(diff((d) => (d['paths']['/v1/things'].post.requestBody.required = true)))).toEqual(['request-body-now-required']);
    expect(
      kinds(
        diff((d) => {
          const schema = d['paths']['/v1/things'].post.requestBody.content['application/json'].schema;
          schema.properties.kind = { type: 'string' };
          schema.required = ['kind'];
        }),
      ),
    ).toEqual(['required-property-added']);
  });

  it('rejects a removed response property and a removed success response', () => {
    expect(new Set(kinds(diff((d) => delete d['components'].schemas.Thing.properties.id)))).toEqual(new Set(['property-removed']));
    expect(kinds(diff((d) => delete d['paths']['/v1/things'].post.responses['201']))).toEqual(['response-removed']);
  });

  it('rejects a response property that changes type', () => {
    expect(new Set(kinds(diff((d) => (d['components'].schemas.Thing.properties.id = { type: 'integer' }))))).toEqual(new Set(['type-changed']));
  });

  it('rejects a public route that starts to require authentication', () => {
    const base = apiDoc('demo', { '/v1/open': { get: operation({ security: [] }) } });
    const head = clone(base) as Record<string, any>;
    delete head['paths']['/v1/open'].get.security;
    expect(kinds(compareOpenApi({ 'demo.yaml': base }, { 'demo.yaml': head }))).toEqual(['auth-tightened']);
  });

  it('rejects a changed server path because every route moves', () => {
    expect(kinds(diff((d) => (d['servers'][0].url = '/api/demo2')))).toEqual(['operation-removed', 'operation-removed', 'operation-removed']);
  });

  it('resolves $refs across documents', () => {
    const shared = { 'shared.yaml': { paths: {}, components: { schemas: { Id: { type: 'string' } } } } };
    const doc = (id: string) => apiDoc('demo', { '/v1/x': { get: operation() } }, { type: 'object', properties: { id: { $ref: `shared.yaml#/components/schemas/${id}` } } });
    const head = { ...shared, 'shared.yaml': { paths: {}, components: { schemas: { Id: { type: 'integer' } } } } };
    expect(kinds(compareOpenApi({ ...shared, 'demo.yaml': doc('Id') }, { ...head, 'demo.yaml': doc('Id') }))).toEqual(['type-changed']);
  });
});

describe('compatible OpenAPI changes', () => {
  it('accepts new routes, new optional parameters, new response properties and new body fields', () => {
    const problems = diff((d) => {
      d['paths']['/v1/new'] = { get: operation() };
      d['paths']['/v1/things'].get.parameters.push(param('page'));
      d['components'].schemas.Thing.properties.extra = { type: 'string' };
      d['paths']['/v1/things'].post.requestBody.content['application/json'].schema.properties.color = { type: 'string' };
      d['paths']['/v1/things'].post.responses['400'] = { description: 'bad' };
    });
    expect(problems).toEqual([]);
  });

  it('accepts a route that moved to another module document', () => {
    const base = { 'a.yaml': apiDoc('a', { '/v1/x': { get: operation() } }) };
    const head = { 'a.yaml': apiDoc('a', {}), 'b.yaml': apiDoc('a', { '/v1/x': { get: operation() } }) };
    expect(compareOpenApi(base, head)).toEqual([]);
    expect(compareOpenApi(base, head, 'a')).toEqual([]);
  });
});

describe('retiring deprecated contract parts (api.md §2.6, pre-launch)', () => {
  it('accepts removing a route the base marks deprecated, but no other route', () => {
    const base = clone(baseDoc()) as Record<string, any>;
    base['paths']['/v1/things/{id}'].delete.deprecated = true;
    const head = clone(base) as Record<string, any>;
    delete head['paths']['/v1/things/{id}'];
    expect(compareOpenApi({ 'demo.yaml': base }, { 'demo.yaml': head })).toEqual([]);
    delete head['paths']['/v1/things'].post;
    expect(kinds(compareOpenApi({ 'demo.yaml': base }, { 'demo.yaml': head }))).toEqual(['operation-removed']);
  });
});
