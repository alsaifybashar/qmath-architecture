import { ConverseStreamCommand, ThrottlingException, ValidationException, type ConverseStreamOutput } from '@aws-sdk/client-bedrock-runtime';
import { describe, expect, it, vi } from 'vitest';
import { BreakerOpenError, MODELS, NonEuProfileError, createBedrock, type Send, type StreamEvent } from '../src/index.js';

const messages = [{ role: 'user' as const, content: [{ text: 'Vad är derivatan av x^2?' }] }];

async function* events(...evs: ConverseStreamOutput[]) {
  for (const ev of evs) yield await Promise.resolve(ev);
}

async function collect(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

const throttled = () => new ThrottlingException({ message: 'slow down', $metadata: {} });

describe('createBedrock', () => {
  it('streams text and usage from an eu. profile', async () => {
    const send = vi.fn<Send>(() =>
      Promise.resolve({
        stream: events(
          { messageStart: { role: 'assistant' } },
          { contentBlockDelta: { contentBlockIndex: 0, delta: { text: '2' } } },
          { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'x' } } },
          { messageStop: { stopReason: 'end_turn' } },
          { metadata: { usage: { inputTokens: 12, outputTokens: 2, totalTokens: 14 }, metrics: { latencyMs: 5 } } },
        ),
      }),
    );
    const out = await collect(createBedrock({ send }).stream({ model: MODELS.R2, messages, maxTokens: 512 }));

    expect(out).toEqual([
      { type: 'text', text: '2' },
      { type: 'text', text: 'x' },
      { type: 'done', profileId: 'eu.anthropic.claude-haiku-5-5', stopReason: 'end_turn', usage: { inputTokens: 12, outputTokens: 2, totalTokens: 14 } },
    ]);
    const cmd = send.mock.calls[0]?.[0];
    expect(cmd).toBeInstanceOf(ConverseStreamCommand);
    expect(cmd?.input).toMatchObject({
      modelId: 'eu.anthropic.claude-haiku-5-5',
      inferenceConfig: { maxTokens: 512 },
      additionalModelRequestFields: MODELS.R2.additionalModelRequestFields,
    });
  });

  it('refuses a non-eu profile before calling Bedrock', async () => {
    const send = vi.fn<Send>();
    const bedrock = createBedrock({ send });
    await expect(bedrock.converse({ model: { profileId: 'global.anthropic.claude-haiku-5-5' }, messages, maxTokens: 10 })).rejects.toThrow(NonEuProfileError);
    await expect(collect(bedrock.stream({ model: { profileId: 'us.anthropic.claude-haiku-5-5' }, messages, maxTokens: 10 }))).rejects.toThrow(NonEuProfileError);
    expect(send).not.toHaveBeenCalled();
  });

  it('counts throttling, in-stream faults and timeouts, then fails fast while open', async () => {
    const changes: string[] = [];
    let call = 0;
    const send = vi.fn<Send>((_cmd, { abortSignal }) => {
      call += 1;
      if (call === 1) return Promise.reject(throttled());
      if (call === 2) return Promise.resolve({ stream: events({ throttlingException: throttled() }) });
      return new Promise((_, reject) => abortSignal.addEventListener('abort', () => reject(abortSignal.reason as Error)));
    });
    const bedrock = createBedrock({
      send,
      breaker: { failureThreshold: 3 },
      onBreakerChange: (id, state, reason) => changes.push(`${id} ${state} ${reason}`),
    });
    const ask = { model: MODELS.R1, messages, maxTokens: 10, timeoutMs: 5 };

    await expect(collect(bedrock.stream(ask))).rejects.toBeInstanceOf(ThrottlingException);
    await expect(collect(bedrock.stream(ask))).rejects.toBeInstanceOf(ThrottlingException);
    await expect(bedrock.converse(ask)).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(bedrock.converse(ask)).rejects.toBeInstanceOf(BreakerOpenError);

    expect(send).toHaveBeenCalledTimes(3);
    expect(changes).toEqual(['eu.anthropic.claude-haiku-5-5 OPEN TimeoutError']);
    expect(bedrock.breaker(MODELS.R3.profileId).current).toBe('CLOSED');
  });

  it('does not count caller mistakes or caller aborts against the breaker', async () => {
    const controller = new AbortController();
    const send = vi.fn<Send>((_cmd, { abortSignal }) => {
      if (!abortSignal.aborted) controller.abort();
      return Promise.reject(new ValidationException({ message: 'bad', $metadata: {} }));
    });
    const bedrock = createBedrock({ send, breaker: { failureThreshold: 1 } });

    await expect(bedrock.converse({ model: MODELS.GRADE, messages, maxTokens: 10 })).rejects.toBeInstanceOf(ValidationException);
    await expect(bedrock.converse({ model: MODELS.GRADE, messages, maxTokens: 10, signal: controller.signal })).rejects.toThrow();
    expect(bedrock.breaker(MODELS.GRADE.profileId).current).toBe('CLOSED');
  });

  it('returns the text of a converse call', async () => {
    const send = vi.fn<Send>(() =>
      Promise.resolve({
        output: { message: { role: 'assistant', content: [{ text: '{"score":1}' }] } },
        stopReason: 'end_turn',
        usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
      }),
    );
    await expect(createBedrock({ send }).converse({ model: MODELS.GRADE, messages, maxTokens: 64 })).resolves.toEqual({
      profileId: 'eu.anthropic.claude-haiku-5-5',
      text: '{"score":1}',
      stopReason: 'end_turn',
      usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    });
  });

  it('needs AWS_REGION and AWS_ROLE_ARN without a sender', async () => {
    await expect(createBedrock({ env: {} }).converse({ model: MODELS.R1, messages, maxTokens: 1 })).rejects.toThrow(/AWS_ROLE_ARN/);
  });
});
