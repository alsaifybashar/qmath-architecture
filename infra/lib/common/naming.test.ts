import { describe, expect, it } from 'vitest';
import { moduleStackIds, QMATH_MODULES, resourceName, ssmParameterName, type Owner } from './naming.js';
import type { EnvName } from '../../config/types.js';

describe('resourceName', () => {
  it('formats qmath-{env}-{module}-{name}', () => {
    expect(resourceName('dev', 'exams', 'events-dlq')).toBe('qmath-dev-exams-events-dlq');
    expect(resourceName('prod', 'platform', 'bus')).toBe('qmath-prod-platform-bus');
  });

  it.each(['', 'Upper', 'has space', 'under_score', '-lead', 'trail-', 'a--b', 'a/b'])('rejects name %j', (name) => {
    expect(() => resourceName('dev', 'exams', name)).toThrow(/Invalid resource name/);
  });

  it('rejects unknown modules and environments', () => {
    expect(() => resourceName('dev', 'nope' as Owner, 'x')).toThrow(/Invalid module or owner/);
    expect(() => resourceName('staging' as EnvName, 'exams', 'x')).toThrow(/Invalid environment/);
  });
});

describe('ssmParameterName', () => {
  it('formats /qmath/{env}/{owner}/{name}', () => {
    expect(ssmParameterName('prod', 'profile', 'table-name')).toBe('/qmath/prod/profile/table-name');
    expect(ssmParameterName('dev', 'maintenance', 'tutor')).toBe('/qmath/dev/maintenance/tutor');
  });

  it('allows nested segments', () => {
    expect(ssmParameterName('dev', 'privacy', 'participants/exams')).toBe('/qmath/dev/privacy/participants/exams');
  });

  it.each(['', '/lead', 'trail/', 'a//b', 'A', 'a b', 'a_b'])('rejects name %j', (name) => {
    expect(() => ssmParameterName('dev', 'profile', name)).toThrow(/Invalid SSM parameter name/);
  });

  it('rejects unknown owners and environments', () => {
    expect(() => ssmParameterName('dev', 'nope' as Owner, 'x')).toThrow(/Invalid module or owner/);
    expect(() => ssmParameterName('qa' as EnvName, 'profile', 'x')).toThrow(/Invalid environment/);
  });
});

describe('moduleStackIds', () => {
  it('returns {Module}-Data and {Module}-Svc for every module', () => {
    expect(moduleStackIds('profile')).toEqual({ data: 'Profile-Data', svc: 'Profile-Svc' });
    expect(QMATH_MODULES).toHaveLength(11);
    for (const m of QMATH_MODULES) {
      expect(moduleStackIds(m).data).toMatch(/^[A-Z][a-z]+-Data$/);
    }
  });

  it('rejects platform owners', () => {
    expect(() => moduleStackIds('bus' as never)).toThrow(/not a business module/);
  });
});
