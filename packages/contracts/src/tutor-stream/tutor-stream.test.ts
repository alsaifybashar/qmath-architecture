import { describe, expect, it } from 'vitest';
import {
  decodeFrames,
  decodeStream,
  encodeFrame,
  encodeFrameBytes,
  encodeFrames,
  happyPathFrames,
  messageRequest,
  midStreamErrorFrames,
  PING_FRAME,
  quotaExhaustedFrames,
  sampleDone,
  sampleError,
  sampleMeta,
  sampleRequest,
  streamFrame,
  TutorStreamDecoder,
  TutorStreamProtocolError,
  type StreamFrame,
} from './index.js';

const roundTrip = (frames: StreamFrame[]) => decodeFrames(encodeFrames(frames));

describe('encodeFrame', () => {
  it('writes the api.md §5 layout for meta, delta and done', () => {
    expect(encodeFrame(sampleMeta)).toBe(
      'event: meta\ndata: {"messageId":"msg_01J0000000000000000000000B","route":"R2","model":"haiku-5.5","promptVersion":"tutor-r2@14","degraded":false,"degradedReason":null}\n\n',
    );
    expect(encodeFrame({ event: 'delta', data: { text: ' = 2x.' } })).toBe('event: delta\ndata: {"text":" = 2x."}\n\n');
    expect(encodeFrame(sampleDone)).toMatch(/^event: done\ndata: \{.*"quotaRemaining":\{"daily":7,"monthly":88,"deepDaily":1\}\}\n\n$/);
  });

  it('writes the ping as an SSE comment', () => {
    expect(encodeFrame({ event: 'ping' })).toBe(': ping\n\n');
    expect(PING_FRAME).toBe(': ping\n\n');
  });

  it('keeps newlines inside delta text on a single data line', () => {
    const wire = encodeFrame({ event: 'delta', data: { text: 'line1\nline2\r\nline3' } });
    expect(wire.split('\n').filter((l) => l.startsWith('data:'))).toHaveLength(1);
    expect(wire.includes('\r')).toBe(false);
  });

  it('refuses to emit off-contract frames', () => {
    const bad = [
      { event: 'meta', data: { ...sampleMeta.data, route: 'R9' } },
      { event: 'meta', data: { ...sampleMeta.data, degradedReason: 'nope' } },
      { event: 'done', data: { ...sampleDone.data, finishReason: 'guardrail' } },
      { event: 'done', data: { ...sampleDone.data, quotaRemaining: { daily: -1, monthly: 0, deepDaily: 0 } } },
      { event: 'error', data: { ...sampleError.data, code: 'RATE_LIMITED' } },
      { event: 'delta', data: { text: 'x', extra: 1 } },
      { event: 'thinking', data: { text: 'x' } },
    ] as unknown as StreamFrame[];
    for (const frame of bad) expect(() => encodeFrame(frame)).toThrow(TutorStreamProtocolError);
  });

  it('encodes bytes identically to text', () => {
    expect(new TextDecoder().decode(encodeFrameBytes(sampleMeta))).toBe(encodeFrame(sampleMeta));
  });
});

describe('round trip', () => {
  it.each([
    ['happy path with ping', happyPathFrames],
    ['quota exhausted in done', quotaExhaustedFrames],
    ['mid-stream error', midStreamErrorFrames],
  ])('%s', (_name, frames) => {
    expect(roundTrip(frames)).toEqual(frames);
  });

  it('round-trips every degradedReason, route, finishReason and error code', () => {
    for (const degradedReason of ['cap85', 'cap95', 'pool85', 'pool100', 'userSoftCap', 'fallback', 'breaker'] as const) {
      for (const route of ['R1', 'R2', 'R3', 'OFFTOPIC', 'REFUSED'] as const) {
        const frames: StreamFrame[] = [
          { event: 'meta', data: { ...sampleMeta.data, route, degraded: true, degradedReason } },
          sampleDone,
        ];
        expect(roundTrip(frames)).toEqual(frames);
      }
    }
    for (const finishReason of ['end_turn', 'max_tokens'] as const) {
      const frames: StreamFrame[] = [sampleMeta, { event: 'done', data: { ...sampleDone.data, finishReason } }];
      expect(roundTrip(frames)).toEqual(frames);
    }
    for (const code of ['MODEL_TIMEOUT', 'MODEL_ERROR', 'INTERNAL'] as const) {
      for (const retryable of [true, false]) {
        const frames: StreamFrame[] = [{ event: 'error', data: { ...sampleError.data, code, retryable } }];
        expect(roundTrip(frames)).toEqual(frames);
      }
    }
  });

  it('keeps LaTeX, backslashes, quotes and newlines in delta text intact', () => {
    const text = 'Se $$\\int_0^1 x\\,dx = \\tfrac12$$ och "citat"\n\n- punkt\r\n- åäö 😀  ';
    const frames: StreamFrame[] = [sampleMeta, { event: 'delta', data: { text } }, sampleDone];
    expect(roundTrip(frames)).toEqual(frames);
  });

  it('allows an empty delta and omitted cacheReadTokens', () => {
    const frames: StreamFrame[] = [
      sampleMeta,
      { event: 'delta', data: { text: '' } },
      { event: 'done', data: { ...sampleDone.data, usage: { inputTokens: 1, outputTokens: 0 } } },
    ];
    expect(roundTrip(frames)).toEqual(frames);
  });

  it('allows an error before the first meta frame', () => {
    expect(roundTrip([sampleError])).toEqual([sampleError]);
  });
});

describe('TutorStreamDecoder chunking', () => {
  const wire = encodeFrames(happyPathFrames);

  it('decodes when the input is split at every possible byte offset', () => {
    const bytes = new TextEncoder().encode(wire);
    for (let i = 1; i < bytes.length; i++) {
      const decoder = new TutorStreamDecoder();
      const frames = [...decoder.push(bytes.slice(0, i)), ...decoder.push(bytes.slice(i)), ...decoder.end()];
      expect(frames).toEqual(happyPathFrames);
    }
  });

  it('decodes one byte at a time (multibyte characters split)', () => {
    const decoder = new TutorStreamDecoder();
    const frames: StreamFrame[] = [];
    for (const byte of new TextEncoder().encode(wire)) frames.push(...decoder.push(new Uint8Array([byte])));
    frames.push(...decoder.end());
    expect(frames).toEqual(happyPathFrames);
  });

  it.each([
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])('accepts %s line endings, also when split across chunks', (_n, eol) => {
    const converted = wire.replaceAll('\n', eol);
    expect(decodeFrames(converted)).toEqual(happyPathFrames);
    const decoder = new TutorStreamDecoder();
    const frames: StreamFrame[] = [];
    for (const ch of converted) frames.push(...decoder.push(ch));
    frames.push(...decoder.end());
    expect(frames).toEqual(happyPathFrames);
  });

  it('joins multi-line data fields with a newline and tolerates a missing space after the colon', () => {
    const text =
      'event:meta\ndata:{"messageId":"m1","route":"R1","model":"x","promptVersion":"p@1",\n' +
      'data: "degraded":false,"degradedReason":null}\n\n' +
      'event: done\ndata: {"messageId":"m1","finishReason":"end_turn","usage":{"inputTokens":1,"outputTokens":1},"quotaRemaining":{"daily":1,"monthly":1,"deepDaily":0}}\n\n';
    expect(decodeFrames(text).map((f) => f.event)).toEqual(['meta', 'done']);
  });

  it('strips a leading BOM, treats other comments as pings and skips unknown events', () => {
    const frames = decodeFrames('﻿: keepalive\n\nevent: future\ndata: {}\n\n' + encodeFrames([sampleMeta, sampleDone]));
    expect(frames.map((f) => f.event)).toEqual(['ping', 'meta', 'done']);
  });

  it('emits frames as soon as they are complete', () => {
    const decoder = new TutorStreamDecoder();
    expect(decoder.push(encodeFrame(sampleMeta).slice(0, -1))).toEqual([]);
    expect(decoder.push('\n')).toEqual([sampleMeta]);
    expect(decoder.terminated).toBeNull();
    decoder.push(encodeFrame(sampleDone));
    expect(decoder.terminated).toBe('done');
    expect(decoder.end()).toEqual([]);
  });
});

describe('TutorStreamDecoder protocol errors', () => {
  const meta = encodeFrame(sampleMeta);
  const done = encodeFrame(sampleDone);
  const delta = encodeFrame({ event: 'delta', data: { text: 'x' } });
  const err = encodeFrame(sampleError);

  it.each([
    ['invalid JSON', 'event: delta\ndata: {nope\n\n'],
    ['schema violation', meta + 'event: delta\ndata: {"text":1}\n\n'],
    ['delta before meta', delta],
    ['done before meta', done],
    ['duplicate meta', meta + meta],
    ['frame after done', meta + done + delta],
    ['frame after error', meta + err + delta],
    ['ping after done', meta + done + ': ping\n\n'],
    ['second terminal frame', meta + done + err],
  ])('rejects %s', (_name, input) => {
    expect(() => decodeFrames(input)).toThrow(TutorStreamProtocolError);
  });

  it('ignores a field added by a newer server instead of rejecting the frame', () => {
    const frames = decodeFrames(meta + 'event: delta\ndata: {"text":"a","thinking":"b"}\n\n' + done);
    expect(frames[1]).toEqual({ event: 'delta', data: { text: 'a' } });
  });

  it('rejects a stream that ends without done or error', () => {
    expect(() => decodeFrames(meta + delta)).toThrow(/without a done or error/);
    expect(() => decodeFrames('')).toThrow(TutorStreamProtocolError);
  });

  it('discards a truncated final event rather than delivering a half frame', () => {
    expect(() => decodeFrames(meta + done.slice(0, -2))).toThrow(/without a done or error/);
  });

  it('rejects invalid UTF-8', () => {
    expect(() => new TutorStreamDecoder().push(new Uint8Array([0xff, 0xfe]))).toThrow(TutorStreamProtocolError);
  });
});

describe('decodeStream', () => {
  const bytes = new TextEncoder().encode(encodeFrames(midStreamErrorFrames));

  it('decodes a fetch-style ReadableStream', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 20));
        controller.enqueue(bytes.slice(20));
        controller.close();
      },
    });
    const frames: StreamFrame[] = [];
    for await (const frame of decodeStream(stream)) frames.push(frame);
    expect(frames).toEqual(midStreamErrorFrames);
  });

  it('decodes an async iterable of strings', async () => {
    async function* chunks() {
      yield encodeFrames(quotaExhaustedFrames);
    }
    const frames: StreamFrame[] = [];
    for await (const frame of decodeStream(chunks())) frames.push(frame);
    expect(frames).toEqual(quotaExhaustedFrames);
  });

  it('throws when the connection closes before done or error', async () => {
    async function* chunks() {
      yield encodeFrame(sampleMeta);
    }
    await expect(async () => {
      for await (const frame of decodeStream(chunks())) void frame;
    }).rejects.toThrow(TutorStreamProtocolError);
  });
});

describe('request and frame schemas', () => {
  it('accepts the api.md §5 request', () => {
    expect(messageRequest.parse(sampleRequest)).toEqual(sampleRequest);
  });

  it('caps the question at 4,000 characters and rejects unknown fields', () => {
    expect(messageRequest.safeParse({ ...sampleRequest, question: 'a'.repeat(4000) }).success).toBe(true);
    expect(messageRequest.safeParse({ ...sampleRequest, question: 'a'.repeat(4001) }).success).toBe(false);
    expect(messageRequest.safeParse({ ...sampleRequest, question: '' }).success).toBe(false);
    expect(messageRequest.safeParse({ ...sampleRequest, lessonText: 'x' }).success).toBe(false);
    expect(messageRequest.safeParse({ ...sampleRequest, mode: 'turbo' }).success).toBe(false);
  });

  it('streamFrame validates the discriminated union', () => {
    for (const frame of [...happyPathFrames, sampleError]) expect(streamFrame.safeParse(frame).success).toBe(true);
    expect(streamFrame.safeParse({ event: 'meta' }).success).toBe(false);
  });
});
