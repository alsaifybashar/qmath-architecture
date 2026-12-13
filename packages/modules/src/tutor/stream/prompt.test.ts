import { describe, expect, it } from 'vitest';
import { buildSystem, chooseRoute, modelName } from './prompt.js';

describe('prompt', () => {
  it('routes deep mode to R3, reasoning to R2 and short questions to R1', () => {
    expect(chooseRoute('Vad är 2+2?', 'deep')).toBe('R3');
    expect(chooseRoute('Varför är derivatan av x^2 lika med 2x?', 'normal')).toBe('R2');
    expect(chooseRoute('x'.repeat(301), 'normal')).toBe('R2');
    expect(chooseRoute('Vad är 2+2?', 'normal')).toBe('R1');
  });

  it('puts a cache checkpoint after the system prompt and after the lesson pack', () => {
    expect(buildSystem('sv', undefined)).toHaveLength(2);
    const blocks = buildSystem('en', '{"title":"Limits"}');
    expect(blocks.map((b) => ('cachePoint' in b ? 'cache' : 'text'))).toEqual(['text', 'cache', 'text', 'cache']);
    expect(JSON.stringify(blocks)).toContain('LaTeX');
  });

  it('names models for the client', () => {
    expect(modelName('eu.anthropic.claude-haiku-5-5')).toBe('haiku-5.5');
    expect(modelName('eu.amazon.nova-2-lite-v1:0')).toBe('nova-2-lite');
  });
});
