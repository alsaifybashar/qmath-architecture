import { describe, expect, it } from 'vitest';
import { claimsFromEvent, listClaim } from '../src/index.js';
import { problemOf } from './helpers.js';

describe('listClaim', () => {
  it('reads the API Gateway bracket form, arrays, JSON, commas and scopes', () => {
    expect(listClaim({ a: '[x y]' }, 'a')).toEqual(['x', 'y']);
    expect(listClaim({ a: ['x', 'y', 3, ''] }, 'a')).toEqual(['x', 'y']);
    expect(listClaim({ a: '["x","y"]' }, 'a')).toEqual(['x', 'y']);
    expect(listClaim({ a: '[x, y]' }, 'a')).toEqual(['x', 'y']);
    expect(listClaim({ a: 'x y  z' }, 'a')).toEqual(['x', 'y', 'z']);
    expect(listClaim({ a: 'solo' }, 'a')).toEqual(['solo']);
  });

  it('returns an empty list for absent or non-list values', () => {
    expect(listClaim({}, 'a')).toEqual([]);
    expect(listClaim({ a: 42 }, 'a')).toEqual([]);
    expect(listClaim({ a: '[]' }, 'a')).toEqual([]);
    expect(listClaim({ a: '' }, 'a')).toEqual([]);
  });
});

describe('claimsFromEvent', () => {
  it('reads HTTP API and REST authorizer claims', () => {
    const http = { requestContext: { authorizer: { jwt: { claims: { a: '1' } } } } };
    const rest = { requestContext: { authorizer: { claims: { b: '2' } } } };
    expect(claimsFromEvent(http)).toEqual({ a: '1' });
    expect(claimsFromEvent(rest)).toEqual({ b: '2' });
  });

  it('is 401 UNAUTHENTICATED without authorizer claims', () => {
    for (const event of [{}, { requestContext: {} }, { requestContext: { authorizer: { jwt: {} } } }, { requestContext: { authorizer: { claims: 'x' } } }]) {
      const error = problemOf(() => claimsFromEvent(event));
      expect(error.status).toBe(401);
      expect(error.code).toBe('UNAUTHENTICATED');
    }
  });
});
