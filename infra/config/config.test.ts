import { describe, expect, it } from 'vitest';
import { ACCOUNTS, getEnvConfig, resolveEnvConfigs } from './index.js';
import { edgeEnvironment, regionalEnvironment } from '../lib/common/environment.js';

describe('env config', () => {
  it('pins each environment to its own account in eu-north-1', () => {
    const dev = getEnvConfig('dev');
    const prod = getEnvConfig('prod');
    expect(dev.account).toBe('117545859546');
    expect(prod.account).toBe('714856392867');
    expect(dev.region).toBe('eu-north-1');
    expect(prod.region).toBe('eu-north-1');
    expect(dev.account).toBe(ACCOUNTS.dev);
    expect(prod.account).toBe(ACCOUNTS.prod);
  });

  it('puts edge stacks in us-east-1 in the same account', () => {
    for (const name of ['dev', 'prod']) {
      const cfg = getEnvConfig(name);
      expect(edgeEnvironment(cfg)).toEqual({ account: cfg.account, region: 'us-east-1' });
      expect(regionalEnvironment(cfg)).toEqual({ account: cfg.account, region: 'eu-north-1' });
    }
  });

  it('uses the domain layout of README section 15', () => {
    const dev = getEnvConfig('dev').domains;
    const prod = getEnvConfig('prod').domains;
    expect(dev.app).toBe('app.dev.qmath.example');
    expect(dev.originApi).toBe('origin-api.dev.qmath.example');
    expect(prod.app).toBe('app.qmath.example');
    expect(prod.originAdminApi).toBe('origin-admin-api.qmath.example');
    expect(prod.authAdmin).toBe('auth-admin.qmath.example');
  });

  it('keeps dev and prod on different accounts', () => {
    expect(getEnvConfig('dev').account).not.toBe(getEnvConfig('prod').account);
  });

  it('rejects unknown environments', () => {
    expect(() => getEnvConfig('staging')).toThrow(/Unknown environment "staging"/);
  });

  it('selects both environments by default and one when named', () => {
    expect(resolveEnvConfigs(undefined).map((c) => c.name)).toEqual(['dev', 'prod']);
    expect(resolveEnvConfigs('all').map((c) => c.name)).toEqual(['dev', 'prod']);
    expect(resolveEnvConfigs('prod').map((c) => c.name)).toEqual(['prod']);
  });
});
