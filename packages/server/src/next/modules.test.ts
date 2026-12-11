import { describe, expect, it } from 'vitest';
import { moduleFromApiPath } from './modules.js';

describe('moduleFromApiPath', () => {
  it('maps /api/{module}/v1 paths to the module', () => {
    expect(moduleFromApiPath('/api/exams/v1/exams')).toBe('exams');
    expect(moduleFromApiPath('/api/billing/v1')).toBe('billing');
    expect(moduleFromApiPath('/api/admin/v1/flags')).toBe('admin');
  });

  it('ignores everything else, including unknown module names', () => {
    expect(moduleFromApiPath('/api/unknown/v1/x')).toBeUndefined();
    expect(moduleFromApiPath('/api/internal/consumers/exams')).toBeUndefined();
    expect(moduleFromApiPath('/api/exams/v2/x')).toBeUndefined();
    expect(moduleFromApiPath('/en/api/exams/v1/x')).toBeUndefined();
    expect(moduleFromApiPath('/')).toBeUndefined();
  });
});
