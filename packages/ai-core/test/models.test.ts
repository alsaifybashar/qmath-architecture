import { describe, expect, it } from 'vitest';
import { MODELS, NonEuProfileError, assertEuProfile, selectModel } from '../src/index.js';

describe('selectModel', () => {
  it('maps the ADR-0014 tiers', () => {
    expect(selectModel('R1').profileId).toBe('eu.anthropic.claude-haiku-5-5');
    expect(selectModel('R1').additionalModelRequestFields).toEqual({ thinking: { type: 'disabled' } });
    expect(selectModel('R2').additionalModelRequestFields).toMatchObject({ output_config: { effort: 'medium' } });
    expect(selectModel('R3').profileId).toBe('eu.anthropic.claude-sonnet-5-5');
    expect(selectModel('GRADE').additionalModelRequestFields).toMatchObject({ output_config: { effort: 'high' } });
    expect(selectModel('CLASSIFY').profileId).toMatch(/^eu\.amazon\.nova-micro/);
  });

  it('falls back inside the EU', () => {
    expect(selectModel('R1', { fallback: true }).profileId).toMatch(/^eu\.amazon\.nova-2-lite/);
    expect(selectModel('R3', { fallback: true })).toBe(MODELS.GRADE);
    expect(selectModel('CLASSIFY', { fallback: true })).toBe(MODELS.CLASSIFY);
  });

  it('applies the spend ladder', () => {
    expect(selectModel('R3', { noDeep: true })).toBe(MODELS.GRADE);
    expect(selectModel('R3', { haikuOnly: true })).toBe(MODELS.R1);
    expect(selectModel('R2', { haikuOnly: true })).toBe(MODELS.R1);
  });

  it('only configures eu. profiles', () => {
    for (const spec of Object.values(MODELS)) expect(() => assertEuProfile(spec.profileId)).not.toThrow();
  });
});

describe('assertEuProfile', () => {
  it.each([
    'global.anthropic.claude-haiku-5-5',
    'us.anthropic.claude-haiku-5-5',
    'apac.anthropic.claude-haiku-5-5',
    'anthropic.claude-haiku-5-5',
    'eu',
    'eu.',
    'xeu.anthropic.claude-haiku-5-5',
    'arn:aws:bedrock:eu-north-1::foundation-model/anthropic.claude-haiku-5-5',
  ])('refuses %s', (id) => {
    expect(() => assertEuProfile(id)).toThrow(NonEuProfileError);
  });
});
